"""Offline UI regression test. Requires Python Playwright and a Chromium browser.

Run with python tests/panel_browser.py. Set PLAYWRIGHT_CHANNEL=chrome to use installed Chrome.
"""

import os
import unittest
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


PANEL = Path(__file__).resolve().parents[1] / "plugins" / "pi-durable" / "panel.html"


class PanelTest(unittest.TestCase):
    def setUp(self):
        playwright = sync_playwright().start()
        self.addCleanup(playwright.stop)
        browser = playwright.chromium.launch(channel=os.getenv("PLAYWRIGHT_CHANNEL"))
        self.addCleanup(browser.close)
        context = browser.new_context(offline=True)
        self.page = context.new_page()
        self.el = self.page.locator
        self.online = True
        self.native_available = True
        self.native_review = None
        self.calls = []
        self.messages = []
        self.lose_ack = False
        self.receipts = set()
        self.profiles = {
            "legacy": dict(id="legacy", name="Anterior", managed=True, model="legacy/model",
                           instructions="Instrucciones originales"),
            "external:s/a": dict(id="external:s/a", name="Externo", managed=False, online=False),
        }
        self.page.expose_function("request", self.request)

    def open_panel(self):
        self.page.goto("about:blank")
        self.page.evaluate("window.orca = {plugin: {request: window.request}}")
        self.page.set_content(PANEL.read_text(encoding="utf-8"))
        expect(self.el("html")).to_have_attribute("lang", "en")
        expect(self.page.get_by_role("heading", name="Agents", exact=True)).to_be_visible()
        expect(self.el("#count")).to_contain_text("agent")

    def request(self, method, args, _options):
        self.calls.append((method, args))
        if method == "agents.list":
            summaries = [
                {k: v for k, v in profile.items() if k != "instructions"}
                for profile in self.profiles.values() if self.online or not profile["managed"]
            ]
            if args.get("cursor") == "2":
                return {"agents": summaries[1:]}
            result = {"agents": summaries[:1], "warnings": [] if self.online else ["Start the local service."]}
            if len(summaries) > 1:
                result["nextCursor"] = "2"
            return result
        if method == "chat.openNative":
            if self.native_review and args.get("reviewId") != self.native_review:
                return {"status": "needsReview", "reviewId": self.native_review, "message": "Check your open tabs."}
            if self.native_available:
                return {"status": "opened", "message": "Opened in Orca Chat.", "sessionId": "test-session"}
            raise RuntimeError("Install the Pi Durable provider to use Orca Chat.")
        if method == "chat.read":
            return {"messages": self.messages, "busy": False}
        if method == "chat.send":
            if args["requestId"] not in self.receipts:
                self.receipts.add(args["requestId"])
                self.messages.extend([{"role": "user", "text": args["text"]},
                                      {"role": "assistant", "text": "Copied " + args["text"]}])
            if self.lose_ack:
                self.lose_ack = False
                raise RuntimeError("Delivery unconfirmed")
            return {"submissionId": "test"}
        raise AssertionError(method)

    def test_roster_discovers_new_recruits_without_refresh_and_opens_their_chat(self):
        self.native_available = True
        self.profiles.clear()
        self.open_panel()
        expect(self.el("#list-empty")).to_have_text("No agents available.")
        expect(self.page.get_by_role("button", name="Recruit")).to_have_count(0)
        self.profiles["harbor-guide"] = dict(id="harbor-guide", name="Harbor Guide", model="pi", managed=True)
        row = self.el("#agents .agent").filter(has_text="Harbor Guide")
        expect(row).to_be_visible()
        row.click()
        expect(self.el("#launch-status")).to_have_text("Opened in Orca Chat.")
        self.assertIn(("chat.openNative", {"id": "harbor-guide"}), self.calls)
        self.assertFalse(any(method in ("agents.create", "agents.draft") for method, _ in self.calls))

    def test_background_refresh_preserves_focus_search_and_removes_retired_agents(self):
        self.open_panel()
        self.el("#filter").fill("legacy")
        row = self.el("#agents .agent").filter(has_text="legacy")
        row.focus()
        row.evaluate("el => { window.focusedRow = el }")
        self.page.wait_for_function("document.activeElement === window.focusedRow")
        self.page.wait_for_timeout(2800)
        self.assertGreaterEqual(len([a for m, a in self.calls if m == "agents.list" and not a]), 2)
        self.assertTrue(row.evaluate("el => el === window.focusedRow"))
        self.profiles["legacy"]["name"] = "Legacy revised"
        expect(row).to_contain_text("Legacy revised")
        expect(row).to_be_focused()
        del self.profiles["legacy"]
        expect(self.el("#list-empty")).to_have_text("No agents match your search.")
        expect(self.el("#filter")).to_have_value("legacy")
        expect(self.el("#filter")).to_be_focused()

    def test_each_row_only_opens_chat(self):
        self.open_panel()
        expect(self.el("#agents li")).to_have_count(2)
        expect(self.el("#agents button")).to_have_count(2)
        expect(self.el("#roster button:visible")).to_have_count(3)  # Refresh and two agents.
        for title in ["Details", "Edit", "Evolve", "Delete agent", "Set up local Pi"]:
            expect(self.page.get_by_role("button", name=title)).to_have_count(0)
        expect(self.el("#profile, #delete-confirm, #evolution, #local-setup")).to_have_count(0)
        self.assertEqual({method for method, _ in self.calls}, {"agents.list"})

    def test_native_launch_failure_stays_in_list_for_retry(self):
        self.native_available = False
        self.open_panel()
        row = self.el("#agents .agent").filter(has_text="Anterior")
        row.click()
        expect(self.el("#launch-status")).to_contain_text("Install the Pi Durable provider")
        expect(self.el("#roster")).to_be_visible()
        expect(self.el("#compose")).to_be_hidden()
        self.native_available = True
        row.click()
        expect(self.el("#launch-status")).to_contain_text("Opened")
        self.assertFalse(any(method == "chat.read" for method, _ in self.calls))

    def test_uncertain_launch_requires_an_explicit_new_chat(self):
        self.native_review = "recover-this-launch"
        self.open_panel()
        self.el("#agents .agent").filter(has_text="Anterior").click()
        expect(self.el("#launch-status")).to_contain_text("Check your open tabs")
        self.assertEqual([args for method, args in self.calls if method == "chat.openNative"], [{"id": "legacy"}])
        self.el("#new-native").click()
        expect(self.el("#launch-status")).to_contain_text("Opened")
        self.assertIn(("chat.openNative", {"id": "legacy", "newChat": True, "reviewId": self.native_review}), self.calls)
        expect(self.el("#new-native")).to_be_hidden()

    def test_offline_local_service_retains_external_roster_and_chat(self):
        self.online = False
        self.open_panel()
        expect(self.el("#list-warning")).to_contain_text("Start the local service")
        expect(self.el("#agents li")).to_have_count(1)
        self.el("#agents .agent").click()
        expect(self.el("#chat-title")).to_have_text("Externo")
        self.el("#prompt").fill("Hello")
        expect(self.el("#send")).to_be_disabled()
        expect(self.el("#send-state")).to_contain_text("offline")
        self.el("#chat-back").click()
        expect(self.el("#filter")).to_be_visible()

    def test_external_chat_retries_the_same_message_after_lost_acknowledgment(self):
        self.profiles["external:s/a"]["online"] = True
        self.lose_ack = True
        self.open_panel()
        self.el("#agents .agent").filter(has_text="Externo").click()
        self.el("#prompt").fill("Harbor status")
        self.el("#send").click()
        expect(self.el("#retry-send")).to_be_visible()
        self.el("#retry-send").click()
        expect(self.el("#messages li")).to_have_count(2)
        expect(self.el("#retry-send")).to_be_hidden()
        expect(self.el("#messages li").last).to_contain_text("Copied Harbor status")
        operations = [args for method, args in self.calls if method == "chat.send"]
        self.assertEqual(len(operations), 2)
        self.assertEqual(operations[0], operations[1])
        self.assertEqual(operations[0]["id"], "external:s/a")


if __name__ == "__main__":
    unittest.main()
