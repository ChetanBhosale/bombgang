"""Process-wide PostHog client for the regression test runner."""

import atexit
import os
import sys
from typing import Any


POSTHOG_PROJECT_TOKEN = "POSTHOG_PROJECT_TOKEN"
POSTHOG_HOST = "POSTHOG_HOST"


def _warn_if_development(message: str) -> None:
    if os.getenv("PYTHON_ENV") != "production":
        print(message, file=sys.stderr)


def _create_posthog_client() -> Any | None:
    try:
        from dotenv import load_dotenv
        load_dotenv()
    except Exception:
        pass

    project_token = os.getenv(POSTHOG_PROJECT_TOKEN)
    if not project_token:
        _warn_if_development(
            "POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or "
            "un-configured, this causes events to be silently missed. This error "
            "stops appearing once POSTHOG_PROJECT_TOKEN is configured"
        )
        return None

    host = os.getenv(POSTHOG_HOST)
    if not host:
        _warn_if_development(
            "POSTHOG_HOST variable required by PostHog is missing or un-configured, "
            "this causes events to be silently missed. This error stops appearing "
            "once POSTHOG_HOST is configured"
        )
        return None

    try:
        from posthog import Posthog
    except ImportError:
        _warn_if_development(
            "The PostHog SDK is not installed; events will be missed. "
            "Install the posthog package to enable PostHog."
        )
        return None

    return Posthog(
        project_token,
        host=host,
        enable_exception_autocapture=True,
    )


posthog_client = _create_posthog_client()

if posthog_client is not None:
    atexit.register(posthog_client.shutdown)
