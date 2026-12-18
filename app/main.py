import csv
import io
import json
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.ai import AIRequestError, run_review, safe_error_message
from app.db import get_connection, init_db, now_utc_iso, write_audit


MAX_TEXT_LENGTH = 20000
MAX_TITLE_LENGTH = 200

app = FastAPI()


class DocumentCreate(BaseModel):
    title: str
    text: str


class AIReviewRequest(BaseModel):
    text: str


def review_status(reason):
    if reason == "NONE":
        return "ok"
    if reason == "INVALID_JSON":
        return "error"
    return "needs_review"


def audit_ai_request_failure(action, audit_input, error, started_at):
    write_audit(
        action=action,
        input=audit_input,
        output=f"{type(error).__name__}: {safe_error_message(error)}",
        status="error",
        error="AI_REQUEST_FAILED",
        duration_ms=int((time.perf_counter() - started_at) * 1000),
    )


@app.on_event("startup")
def initialize_database():
    # Инициализирует базу данных при запуске приложения.
    init_db()


@app.post("/documents")
def create_document(document: DocumentCreate):
    # Проверяет данные, создает документ и записывает результат в аудит.
    started_at = time.perf_counter()
    title = document.title.strip()
    text = document.text.strip()
    audit_input = json.dumps(
        {
            "title": title,
            "text_length": len(text),
            "text_preview": text[:200],
        },
        ensure_ascii=False,
    )

    validation_error = None
    if not title:
        validation_error = "EMPTY_TITLE"
    elif not text:
        validation_error = "EMPTY_TEXT"
    elif len(title) > MAX_TITLE_LENGTH:
        validation_error = "TITLE_TOO_LONG"
    elif len(text) > MAX_TEXT_LENGTH:
        validation_error = "TEXT_TOO_LONG"

    if validation_error:
        duration_ms = int((time.perf_counter() - started_at) * 1000)
        write_audit(
            action="create_document",
            input=audit_input,
            status="error",
            error=validation_error,
            duration_ms=duration_ms,
        )
        raise HTTPException(status_code=422, detail=validation_error)

    connection = get_connection()
    try:
        with connection:
            cursor = connection.execute(
                """
                INSERT INTO documents (created_at, title, text)
                VALUES (?, ?, ?)
                """,
                (now_utc_iso(), title, text),
            )
            document_id = cursor.lastrowid
    finally:
        connection.close()

    duration_ms = int((time.perf_counter() - started_at) * 1000)
    write_audit(
        action="create_document",
        input=audit_input,
        output=json.dumps({"document_id": document_id}),
        status="ok",
        duration_ms=duration_ms,
    )
    return {"status": "ok", "document_id": document_id}


@app.post("/ai/review")
def review_text(request: AIReviewRequest):
    started_at = time.perf_counter()
    text = request.text.strip()
    audit_input = text[:2000]

    validation_error = None
    if not text:
        validation_error = "EMPTY_TEXT"
    elif len(text) > MAX_TEXT_LENGTH:
        validation_error = "TEXT_TOO_LONG"

    if validation_error:
        write_audit(
            action="ai_review",
            input=audit_input,
            status="error",
            error=validation_error,
            duration_ms=int((time.perf_counter() - started_at) * 1000),
        )
        raise HTTPException(status_code=422, detail=validation_error)

    try:
        report = run_review(text)
    except AIRequestError as error:
        audit_ai_request_failure("ai_review", audit_input, error, started_at)
        raise HTTPException(status_code=502, detail="AI review request failed")

    raw_answer_preview = report.pop("_raw_answer_preview", None)
    reason = report["review_reason"]
    audit_output = dict(report)
    if raw_answer_preview is not None:
        audit_output["raw_answer_preview"] = raw_answer_preview
    write_audit(
        action="ai_review",
        input=audit_input,
        output=json.dumps(audit_output, ensure_ascii=False),
        status=review_status(reason),
        error=reason if reason != "NONE" else None,
        duration_ms=int((time.perf_counter() - started_at) * 1000),
    )
    return report


@app.post("/documents/{document_id}/review")
def review_document(document_id: int):
    started_at = time.perf_counter()
    audit_input = f"document_id={document_id}"
    connection = get_connection()
    try:
        row = connection.execute(
            "SELECT text FROM documents WHERE id = ?",
            (document_id,),
        ).fetchone()
        if row is None:
            write_audit(
                action="create_review",
                input=audit_input,
                status="error",
                error="DOCUMENT_NOT_FOUND",
                duration_ms=int((time.perf_counter() - started_at) * 1000),
            )
            raise HTTPException(status_code=404, detail="Document not found")
        text = row["text"]
    finally:
        connection.close()

    try:
        report = run_review(text)
    except AIRequestError as error:
        audit_ai_request_failure("create_review", audit_input, error, started_at)
        raise HTTPException(status_code=502, detail="AI review request failed")

    raw_answer_preview = report.pop("_raw_answer_preview", None)
    reason = report["review_reason"]
    review_json = json.dumps(report, ensure_ascii=False)
    connection = get_connection()
    try:
        with connection:
            cursor = connection.execute(
                """
                INSERT INTO reviews
                    (created_at, document_id, review_json, needs_review, error)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    now_utc_iso(),
                    document_id,
                    review_json,
                    int(report["needs_review"]),
                    reason if reason != "NONE" else None,
                ),
            )
            review_id = cursor.lastrowid
    finally:
        connection.close()

    audit_output = {
        "review_id": review_id,
        "needs_review": report["needs_review"],
        "reason": reason if reason != "NONE" else None,
    }
    if raw_answer_preview is not None:
        audit_output["raw_answer_preview"] = raw_answer_preview
    write_audit(
        action="create_review",
        input=audit_input,
        output=json.dumps(audit_output, ensure_ascii=False),
        status=review_status(reason),
        error=reason if reason != "NONE" else None,
        duration_ms=int((time.perf_counter() - started_at) * 1000),
    )
    return {
        "status": "ok",
        "review_id": review_id,
        "needs_review": bool(report["needs_review"]),
        "reason": reason if reason != "NONE" else None,
    }


@app.get("/documents")
def list_documents():
    # Возвращает список документов без их полного текста.
    connection = get_connection()
    try:
        rows = connection.execute(
            """
            SELECT id, title, created_at, LENGTH(text) AS text_length
            FROM documents
            ORDER BY created_at DESC, id DESC
            """
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        connection.close()


@app.get("/reviews")
def list_reviews():
    # Возвращает список проверок вместе с названиями документов.
    connection = get_connection()
    try:
        rows = connection.execute(
            """
            SELECT reviews.id, reviews.document_id,
                   documents.title AS document_title, reviews.created_at,
                   reviews.needs_review, reviews.error
            FROM reviews
            JOIN documents ON documents.id = reviews.document_id
            ORDER BY reviews.created_at DESC, reviews.id DESC
            """
        ).fetchall()
        return [
            {
                "id": row["id"],
                "document_id": row["document_id"],
                "document_title": row["document_title"],
                "created_at": row["created_at"],
                "needs_review": bool(row["needs_review"]),
                "error": row["error"],
            }
            for row in rows
        ]
    finally:
        connection.close()


@app.get("/reviews/{review_id}")
def get_review(review_id: int):
    # Возвращает подробности одной проверки или ошибку, если ее нет.
    connection = get_connection()
    try:
        row = connection.execute(
            """
            SELECT reviews.id, reviews.document_id,
                   documents.title AS document_title,
                   documents.text AS document_text, reviews.created_at,
                   reviews.needs_review, reviews.error, reviews.review_json
            FROM reviews
            JOIN documents ON documents.id = reviews.document_id
            WHERE reviews.id = ?
            """,
            (review_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Review not found")

        review_json = row["review_json"]
        try:
            parsed_review = json.loads(review_json)
        except json.JSONDecodeError:
            parsed_review = review_json

        return {
            "id": row["id"],
            "document_id": row["document_id"],
            "document_title": row["document_title"],
            "document_text": row["document_text"],
            "created_at": row["created_at"],
            "needs_review": bool(row["needs_review"]),
            "error": row["error"],
            "review_json": parsed_review,
        }
    finally:
        connection.close()


def review_csv_text(review, needs_review, error):
    # Формирует строки CSV для структурированного отчета или исходного текста.
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["section", "severity", "text"])

    if isinstance(review, str):
        writer.writerow(["raw", "", review])
        return "\ufeff" + output.getvalue()

    writer.writerow(["needs_review", "", str(needs_review).lower()])
    writer.writerow(["review_reason", "", error or ""])
    writer.writerow(["confidence", "", review.get("confidence", "")])
    writer.writerow(["summary", "", review.get("summary", "")])

    for risk in review.get("risks", []):
        writer.writerow(["risk", risk.get("severity", ""), risk.get("description", "")])
    for section, key in (
        ("missing_requirement", "missing_requirements"),
        ("question", "questions_to_client"),
        ("acceptance_criterion", "acceptance_criteria"),
    ):
        for text in review.get(key, []):
            writer.writerow([section, "", text])

    return "\ufeff" + output.getvalue()


@app.get("/reviews/{review_id}/export")
def export_review(review_id: int, format: str = Query(default="json")):
    # Выгружает сохраненную проверку и записывает результат в аудит.
    started_at = time.perf_counter()
    audit_input = f"review_id={review_id} format={format}"

    if format not in ("json", "csv"):
        write_audit(
            action="export_review",
            input=audit_input,
            status="error",
            error="INVALID_FORMAT",
            duration_ms=int((time.perf_counter() - started_at) * 1000),
        )
        raise HTTPException(status_code=422, detail="INVALID_FORMAT")

    connection = get_connection()
    try:
        row = connection.execute(
            """
            SELECT reviews.id, reviews.document_id,
                   documents.title AS document_title, reviews.created_at,
                   reviews.needs_review, reviews.error, reviews.review_json
            FROM reviews
            JOIN documents ON documents.id = reviews.document_id
            WHERE reviews.id = ?
            """,
            (review_id,),
        ).fetchone()
    finally:
        connection.close()

    if row is None:
        write_audit(
            action="export_review",
            input=audit_input,
            status="error",
            error="REVIEW_NOT_FOUND",
            duration_ms=int((time.perf_counter() - started_at) * 1000),
        )
        raise HTTPException(status_code=404, detail="Review not found")

    review_json = row["review_json"]
    try:
        review = json.loads(review_json)
    except json.JSONDecodeError:
        review = review_json

    if format == "json":
        export_data = {
            "review_id": row["id"],
            "document_id": row["document_id"],
            "document_title": row["document_title"],
            "created_at": row["created_at"],
            "needs_review": bool(row["needs_review"]),
            "error": row["error"],
            "review": review,
        }
        content = json.dumps(export_data, indent=2, ensure_ascii=False).encode("utf-8")
        media_type = "application/json; charset=utf-8"
        filename = f"review-{review_id}.json"
    else:
        content = review_csv_text(
            review, bool(row["needs_review"]), row["error"]
        ).encode("utf-8")
        media_type = "text/csv; charset=utf-8"
        filename = f"review-{review_id}.csv"

    write_audit(
        action="export_review",
        input=audit_input,
        output=json.dumps({"filename": filename, "bytes": len(content)}),
        status="ok",
        duration_ms=int((time.perf_counter() - started_at) * 1000),
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/audit_runs")
def list_audit_runs(limit: int = Query(default=100, ge=1, le=500)):
    # Возвращает последние записи аудита с ограничением количества.
    connection = get_connection()
    try:
        rows = connection.execute(
            """
            SELECT id, created_at, action, input, output, status, error, duration_ms
            FROM audit_runs
            ORDER BY created_at DESC, id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        connection.close()


app.mount(
    "/",
    StaticFiles(directory=Path(__file__).parent / "static", html=True),
    name="static",
)
