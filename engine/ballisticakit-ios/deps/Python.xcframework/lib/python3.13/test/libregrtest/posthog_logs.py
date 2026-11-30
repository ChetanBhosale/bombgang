"""Dedicated OpenTelemetry log export for runner lifecycle records."""

import atexit
import logging
import os
import sys
from typing import Any


POSTHOG_PROJECT_TOKEN = "POSTHOG_PROJECT_TOKEN"
POSTHOG_HOST = "POSTHOG_HOST"

posthog_logger = logging.getLogger("posthog.libregrtest")
posthog_logger.setLevel(logging.INFO)
posthog_logger.propagate = False


def _warn_if_development(message: str) -> None:
    if os.getenv("PYTHON_ENV") != "production":
        print(message, file=sys.stderr)


def _shutdown_logger_provider(logger_provider: Any) -> None:
    try:
        logger_provider.shutdown()
    except Exception:
        pass


def _configure_posthog_log_export() -> None:
    project_token = os.getenv(POSTHOG_PROJECT_TOKEN)
    if not project_token:
        _warn_if_development(
            "POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or "
            "un-configured, this causes events to be silently missed. This error "
            "stops appearing once POSTHOG_PROJECT_TOKEN is configured"
        )
        return

    host = os.getenv(POSTHOG_HOST)
    if not host:
        _warn_if_development(
            "POSTHOG_HOST variable required by PostHog is missing or un-configured, "
            "this causes events to be silently missed. This error stops appearing "
            "once POSTHOG_HOST is configured"
        )
        return

    try:
        from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
        from opentelemetry.sdk._logs import LoggerProvider, LoggingHandler
        from opentelemetry.sdk._logs.export import BatchLogRecordProcessor
    except ImportError:
        _warn_if_development(
            "OpenTelemetry log export is not installed; logs will be missed. "
            "Install opentelemetry-api, opentelemetry-sdk, and "
            "opentelemetry-exporter-otlp to enable PostHog logs."
        )
        return

    logger_provider = LoggerProvider()
    exporter = OTLPLogExporter(
        endpoint=f"{host.rstrip('/')}/i/v1/logs",
        headers={"Authorization": f"Bearer {project_token}"},
        timeout=3,
    )
    logger_provider.add_log_record_processor(
        BatchLogRecordProcessor(exporter, export_timeout_millis=3_000)
    )
    posthog_logger.addHandler(LoggingHandler(logger_provider=logger_provider))
    atexit.register(_shutdown_logger_provider, logger_provider)


_configure_posthog_log_export()
