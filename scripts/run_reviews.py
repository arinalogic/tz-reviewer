import json
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


BASE_URL = "http://127.0.0.1:8000"


def request_json(request):
    with urlopen(request) as response:
        return json.loads(response.read().decode("utf-8"))


def main():
    print(
        f"{'ID':<4} {'Title':<30} {'Needs review':<13} {'Reason':<24} "
        f"{'Risks':<6} {'High':<6} {'Questions':<10} {'Criteria':<8}"
    )
    for document_id in range(1, 11):
        try:
            post_request = Request(
                f"{BASE_URL}/documents/{document_id}/review",
                data=b"{}",
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            review_result = request_json(post_request)
            get_request = Request(
                f"{BASE_URL}/reviews/{review_result['review_id']}"
            )
            review = request_json(get_request)
            report = review["review_json"]
            risks = report["risks"]
            print(
                f"{document_id:<4} "
                f"{review['document_title'][:30]:<30} "
                f"{str(review['needs_review']):<13} "
                f"{str(review['error'] or ''):<24} "
                f"{len(risks):<6} "
                f"{sum(risk['severity'] == 'high' for risk in risks):<6} "
                f"{len(report['questions_to_client']):<10} "
                f"{len(report['acceptance_criteria']):<8}"
            )
        except HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")
            print(f"{document_id}: ERROR HTTP {error.code} {detail}")
        except URLError as error:
            print(f"{document_id}: ERROR {error}")
        except (KeyError, TypeError, ValueError) as error:
            print(f"{document_id}: ERROR {error}")


if __name__ == "__main__":
    main()
