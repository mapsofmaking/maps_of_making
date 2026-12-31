"""One email a day that lists what waits for a person's yes (reviews.py), and none when nothing waits.

Jason, 2026-12-31. The list is only on the server, so a request nobody looked for would wait for ever. One a day and not
one per request: anyone can ask, and a flood must not fill an inbox.

Set in the environment (.env): REVIEW_MAIL_TO (comma-separated), REVIEW_MAIL_FROM, SMTP_HOST, SMTP_PORT (587), SMTP_USER,
SMTP_PASSWORD. Without them nothing is sent, and the log says so on a day something waits. Always encrypted: port 465
is TLS from the start, any other port must offer STARTTLS, or the mail is not sent.

    python3 /app/reviews.py mail          # send today's now
    python3 /app/reviews.py mail --test   # send a test, whatever is waiting
"""
from __future__ import annotations

import logging
import os
import smtplib
import ssl
from email.message import EmailMessage
from typing import NamedTuple, Optional

import reviews

logger = logging.getLogger(__name__)

SHOWN = 30  # the rest is counted: `list` shows them all
_TIMEOUT = 30
_COMMAND = "ssh mom docker exec maps-link-handler python3 /app/reviews.py"


class Settings(NamedTuple):
    host: str
    port: int
    user: str
    password: str
    sender: str
    to: list[str]


def settings() -> Optional[Settings]:
    """The mail account, or None while it is not set up."""
    env = {k: os.environ.get(k, "").strip() for k in
           ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "REVIEW_MAIL_FROM", "REVIEW_MAIL_TO")}
    to = [a.strip() for a in env["REVIEW_MAIL_TO"].split(",") if a.strip()]
    if not (env["SMTP_HOST"] and env["REVIEW_MAIL_FROM"] and to):
        return None
    return Settings(env["SMTP_HOST"], int(env["SMTP_PORT"] or 587), env["SMTP_USER"], env["SMTP_PASSWORD"],
                    env["REVIEW_MAIL_FROM"], to)


def compose(waiting: list[dict], s: Settings) -> EmailMessage:
    """The day's mail. No text of a request goes in the subject: strangers wrote it."""
    n = len(waiting)
    mail = EmailMessage()
    mail["From"], mail["To"] = s.sender, ", ".join(s.to)
    mail["Subject"] = f"Maps of Making: {n} request{'' if n == 1 else 's'} waiting for approval" if n \
        else "Maps of Making: test of the daily email"
    if not n:
        mail.set_content("The daily email about requests waiting for approval works. Nothing is waiting now.\n")
        return mail
    lines = ["These requests wait for your yes before they go on the map.",
             "The names and new addresses were written by whoever asked: check before you approve.", ""]
    for e in waiting[:SHOWN]:
        lines += [reviews.show(e), ""]
    if n > SHOWN:
        lines += [f"And {n - SHOWN} more.", ""]
    lines += ["To answer, with the request's number:", f"    {_COMMAND} approve <number>", f"    {_COMMAND} refuse <number>",
              "How to check a request:",
              "    https://github.com/mapsofmaking/maps_of_making/blob/mom-vps/docs/how-to/operate-the-vps.md#requests-waiting-for-approval"]
    mail.set_content("\n".join(lines) + "\n")
    return mail


def _deliver(mail: EmailMessage, s: Settings) -> None:
    tls = ssl.create_default_context()
    if s.port == 465:
        server: smtplib.SMTP = smtplib.SMTP_SSL(s.host, s.port, timeout=_TIMEOUT, context=tls)
    else:
        server = smtplib.SMTP(s.host, s.port, timeout=_TIMEOUT)
    with server:
        if s.port != 465:
            server.starttls(context=tls)  # raises when the server does not offer it: never in the clear
        if s.user:
            server.login(s.user, s.password)
        server.send_message(mail)


def send(test: bool = False) -> str:
    """Send the day's mail if something waits. Returns what happened, in words; raises when the mail server refuses."""
    waiting = reviews.entries()
    if not waiting and not test:
        return "Nothing is waiting: no mail."
    s = settings()
    if s is None:
        said = f"{len(waiting)} waiting, and no mail account is set (REVIEW_MAIL_TO, REVIEW_MAIL_FROM, SMTP_HOST)."
        logger.warning("[review-mail] %s", said)
        return said
    _deliver(compose(waiting, s), s)
    return f"Sent to {len(s.to)} address{'' if len(s.to) == 1 else 'es'}: {len(waiting)} waiting."
