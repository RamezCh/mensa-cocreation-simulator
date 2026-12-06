import argparse
import sys
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sys.exit("Playwright is missing. Install it once with:\n  pip install playwright\n  python -m playwright install chromium")

ROOT = Path(__file__).resolve().parents[2]
VIEW = {"width": 1600, "height": 1000}


def run_simulation(page, layout_id: str, day_label: str = ""):
    page.goto(BASE)
    page.wait_for_selector("select[aria-label='Open layout']")
    page.select_option("select[aria-label='Open layout']", layout_id)
    page.wait_for_timeout(1500)
    if day_label:
        day = page.locator("label.num:has-text('day') select")
        if day.count():
            day.select_option(label=day_label)
    page.get_by_role("button", name="▶ Run simulation").click()
    page.wait_for_selector("button:has-text('Simulating')", timeout=10000)
    page.wait_for_selector("button:has-text('Simulating')", state="detached", timeout=300000)
    page.wait_for_timeout(800)


def go_live(page, clock: str):
    page.locator("nav button", has_text="Live view").click()
    page.wait_for_timeout(1500)
    t = page.locator("input[type='time']").first
    t.fill(clock)
    t.press("Enter")
    page.wait_for_timeout(2500)


def shot(page, name: str, **kw):
    path = OUT / name
    page.screenshot(path=str(path), **kw)
    print("saved", path.relative_to(ROOT))


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport=VIEW)

        run_simulation(page, "bht_mensa")
        page.locator("nav button", has_text="1 · Design layout").click()
        page.wait_for_timeout(1200)
        shot(page, "design.png")

        go_live(page, "12:25")
        page.get_by_role("button", name="None").click()
        page.wait_for_timeout(800)
        shot(page, "live_view.png")
        page.get_by_role("button", name="Traffic + noise").click()
        page.wait_for_timeout(1500)
        shot(page, "live_heatmap.png")

        page.locator("nav button", has_text="3 · Results").click()
        page.wait_for_timeout(1500)
        walk = page.get_by_role("button", name="Where do people walk?")
        if walk.count():
            walk.first.click()
            page.wait_for_timeout(1200)
        shot(page, "results_traffic.png")
        food = page.locator(".food-results")
        if food.count():
            food.first.scroll_into_view_if_needed()
            page.wait_for_timeout(800)
            shot(page, "food_results.png")

        page.locator("nav button", has_text="Menu").click()
        page.wait_for_timeout(1500)
        tue = page.locator(".day-tabs button", has_text="Tuesday")
        if tue.count():
            tue.first.click()
            page.wait_for_timeout(1500)
        shot(page, "menu.png")

        page.locator("nav button", has_text="Personas").click()
        page.wait_for_timeout(1200)
        shot(page, "personas.png")

        run_simulation(page, "tu_mensa")
        go_live(page, "12:40")
        page.get_by_role("button", name="None").click()
        page.wait_for_timeout(800)
        shot(page, "tu_live_view.png")

        browser.close()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Capture the README screenshots from a running app.")
    ap.add_argument("--url", default="http://127.0.0.1:8000/", help="where the app runs (start it first)")
    ap.add_argument("--out", default=str(ROOT / "docs" / "screenshots"), help="output folder")
    a = ap.parse_args()
    BASE = a.url
    OUT = Path(a.out)
    OUT.mkdir(parents=True, exist_ok=True)
    main()
