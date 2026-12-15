import json
import os
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


# Загружает тестовые документы в запущенный API.
def main():
    sys.stdout.reconfigure(encoding="utf-8")

    base_url = os.environ.get("BASE_URL", "http://127.0.0.1:8000").rstrip("/")
    specs_path = Path(__file__).resolve().parent.parent / "tests_data" / "specs.jsonl"

    with specs_path.open(encoding="utf-8") as specs_file:
        documents = [line for line in specs_file if line.strip()]

    loaded_count = 0
    total_count = len(documents)

    for test_number, line in enumerate(documents, start=1):
        document = json.loads(line)
        body = json.dumps(document, ensure_ascii=False).encode("utf-8")
        request = Request(
            f"{base_url}/documents",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )

        try:
            with urlopen(request) as response:
                answer = json.loads(response.read().decode("utf-8"))
            print(
                f"Test {test_number}: OK "
                f"document_id={answer['document_id']} title={document['title']}"
            )
            loaded_count += 1
        except HTTPError as error:
            error_body = json.loads(error.read().decode("utf-8"))
            print(f"Test {test_number}: ERROR {error.code} {error_body['detail']}")
        except URLError:
            print(f"Server is not reachable at {base_url}. Start it first.")
            sys.exit(1)

    print(f"Loaded {loaded_count} of {total_count}")


if __name__ == "__main__":
    main()
