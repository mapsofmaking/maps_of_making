"""The daily email about requests waiting for approval (review_mail.py)."""
from __future__ import annotations

import smtplib

import pytest

import main
import review_mail
import reviews

ENV = {"REVIEW_MAIL_TO": "a@mom.example, b@mom.example", "REVIEW_MAIL_FROM": "map@mom.example",
       "SMTP_HOST": "smtp.mom.example", "SMTP_USER": "map", "SMTP_PASSWORD": "secret"}


class FakeSMTP:
    """Keeps what was done, in order. `offers_tls` False: a server without STARTTLS."""
    offers_tls = True
    done: list = []

    def __init__(self, host, port, timeout=None, context=None):
        self.done.append((type(self).__name__, host, port))

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        pass

    def starttls(self, context):
        assert context.check_hostname
        if not self.offers_tls:
            raise smtplib.SMTPNotSupportedError("STARTTLS extension not supported by server.")
        self.done.append("tls")

    def login(self, user, password):
        self.done.append(("login", user, password))

    def send_message(self, mail):
        self.done.append(mail)


class FakeSMTPS(FakeSMTP):
    pass


@pytest.fixture(autouse=True)
def smtp(tmp_path, monkeypatch):
    monkeypatch.setenv("SNAPSHOT_DB_PATH", str(tmp_path / "snap.db"))
    for k in (*ENV, "SMTP_PORT"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(smtplib, "SMTP_SSL", FakeSMTPS)
    monkeypatch.setattr(FakeSMTP, "done", [])
    monkeypatch.setattr(FakeSMTP, "offers_tls", True)
    return FakeSMTP


@pytest.fixture
def account(monkeypatch):
    for k, v in ENV.items():
        monkeypatch.setenv(k, v)


def ask(n=1, name="Lab"):
    for i in range(n):
        reviews.ask(reviews.CLAIM, f"lab-{i}", f"https://h{i}.example/space.ttl", {"name": name, "new address": f"https://h{i}.example/space.ttl"})


def test_nothing_waits_no_mail(smtp, account):
    ask()
    reviews.decide(1, reviews.REFUSED)
    assert "no mail" in review_mail.send() and smtp.done == []


def test_what_waits_is_mailed_encrypted_to_everyone(smtp, account):
    ask(2, name="Lab\r\nBcc: x@evil.example\x1b[2J")
    review_mail.send()
    opened, tls, login, mail = smtp.done
    assert opened == ("FakeSMTP", "smtp.mom.example", 587) and tls == "tls" and login[0] == "login"
    assert mail["To"] == "a@mom.example, b@mom.example" and mail["Subject"] == "Maps of Making: 2 requests waiting for approval"
    text = mail.get_content()
    assert "https://h1.example/space.ttl" in text and "approve <number>" in text
    assert mail["Bcc"] is None and "\x1b" not in text and "\nBcc" not in text


def test_a_server_without_encryption_gets_nothing(smtp, account, monkeypatch, capsys):
    ask()
    monkeypatch.setattr(smtp, "offers_tls", False)
    assert reviews.main(["mail"]) == 1 and "Not sent" in capsys.readouterr().out
    assert len(smtp.done) == 1   # opened, then no password and no mail


def test_port_465_is_tls_from_the_start(smtp, account, monkeypatch):
    ask()
    monkeypatch.setenv("SMTP_PORT", "465")
    review_mail.send()
    assert smtp.done[0] == ("FakeSMTPS", "smtp.mom.example", 465) and "tls" not in smtp.done


def test_a_long_list_is_counted(smtp, account):
    ask(review_mail.SHOWN + 5)
    review_mail.send()
    assert "And 5 more." in smtp.done[-1].get_content()


def test_not_set_up_says_so_and_sends_nothing(smtp, capsys):
    ask()
    assert "no mail account" in review_mail.send() and smtp.done == []


def test_the_test_mail_is_sent_with_an_empty_list(smtp, account):
    assert reviews.main(["mail", "--test"]) == 0
    assert "test" in smtp.done[-1]["Subject"]


@pytest.mark.asyncio
async def test_a_mail_server_that_is_down_does_not_stop_the_scheduler(account, monkeypatch):
    ask()

    def down(*a, **kw):
        raise ConnectionRefusedError("down")
    monkeypatch.setattr(smtplib, "SMTP", down)
    await main._review_mail_job()


def test_scheduled_once_a_day_from_config():
    from apscheduler.triggers.cron import CronTrigger
    mail = main.get_config()["review_mail"]
    assert mail["enabled"] is True
    CronTrigger(hour=mail["hour"], minute=mail["minute"], timezone=mail["timezone"])
