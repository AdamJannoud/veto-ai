import json
import pathlib
import sys
import time
import urllib.error
import urllib.request

BACKEND_URL = "http://localhost:8787"
DEFAULT_SECRET = "veto_demo_secret_2026"


def load_webhook_secret() -> str:
    env_path = pathlib.Path(__file__).parent / "backend" / ".env"
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("WEBHOOK_SECRET="):
                val = line.split("=", 1)[1].strip().strip('"').strip("'")
                if val:
                    return val
    return DEFAULT_SECRET


def check_backend() -> bool:
    try:
        with urllib.request.urlopen(f"{BACKEND_URL}/health", timeout=3) as resp:
            return resp.status == 200
    except Exception:
        return False


def send_webhook(payload: dict, secret: str, label: str) -> None:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{BACKEND_URL}/api/webhook/agent-request",
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "x-veto-webhook-key": secret,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            print(f"[OK] {label}")
            print(f"     actionId: {body.get('actionId')} | risk: {body.get('risk')} | tags: {body.get('tags')}")
    except urllib.error.HTTPError as e:
        print(f"[ERROR] {label} -> HTTP {e.code}: {e.read().decode('utf-8', errors='ignore')}")
        sys.exit(1)
    except Exception as e:
        print(f"[ERROR] {label} -> {e}")
        sys.exit(1)


def main() -> None:
    if not check_backend():
        print("[ERROR] السيرفر لا يعمل على http://localhost:8787 — شغّله أولاً من الطرفية 1.")
        sys.exit(1)

    secret = load_webhook_secret()

    # 1. طلب مشاركة خارجية خطر [EXT!] على Drive (لرفضه بـ VETO)
    drive_payload = {
        "title": "Share Q4_Budget.docx with external.user@gmail.com",
        "agentName": "ExternalAgentDemo",
        "callbackUrl": f"{BACKEND_URL}/health",
        "recipientEmail": "external.user@gmail.com",
        "requestedRole": "writer",
        "diff": {
            "before": "Private (No external access)",
            "after": "Editor: external.user@gmail.com",
        },
    }

    # 2. طلب تعديل مستند Docs منخفض الخطورة (للموافقة عليه بـ APPROVE)
    docs_payload = {
        "title": "Update Q4_Project_Proposal.docx",
        "agentName": "DocsAgent",
        "callbackUrl": f"{BACKEND_URL}/health",
        "diff": {
            "before": "Draft v1",
            "after": "Updated Q4 milestones & summary",
        },
    }

    print("جاري إرسال طلبي الوكيل إلى محاكي G2...")
    send_webhook(drive_payload, secret, "1/2 Drive Share [EXT!] (لـ VETO)")
    time.sleep(0.5)
    send_webhook(docs_payload, secret, "2/2 Docs Update (لـ APPROVE)")
    print("\nتم! ستظهر البطاقتان تلقائياً على شاشة المحاكي خلال ثانيتين.")


if __name__ == "__main__":
    main()