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
        page.get_by_role("tab", name="Simulation").click()
        day = page.locator("label.num:has-text('Day') select")
        if day.count():
            day.select_option(label=day_label)
    page.get_by_role("button", name="Simulate", exact=True).click()
    page.wait_for_selector("button:has-text('Simulating')", timeout=10000)
    page.wait_for_selector("button:has-text('Simulating')", state="detached", timeout=300000)
    page.wait_for_timeout(800)


def nav(page, label: str):
    page.locator("nav.tabs").get_by_role("button", name=label, exact=True).click()


def go_live(page, clock: str):
    nav(page, "Live")
    page.wait_for_timeout(1500)
    t = page.locator("input[type='time']").first
    t.fill(clock)
    t.press("Enter")
    page.wait_for_timeout(2500)


def shot(page, name: str, **kw):
    path = OUT / name
    page.screenshot(path=str(path), **kw)
    print("saved", path)


LAYOUT = "tu_quiet_active_modular"   # TU hub, Quiet and active (modular chairs): event, study nooks and lounge
COMPARE = ("tu_day_plan", "tu_quiet_active_desks", "tu_quiet_active")   # also simulated, for the Compare page
PEAK = "12:30"                        # busiest time of the day in the hub


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])   # 3D without a graphics card
        page = browser.new_page(viewport=VIEW)

        run_simulation(page, LAYOUT)
        nav(page, "Architect")
        page.wait_for_timeout(1200)
        shot(page, "design.png")

        go_live(page, PEAK)
        page.get_by_role("button", name="None", exact=True).click()
        page.wait_for_timeout(800)
        shot(page, "live_view.png")
        page.get_by_role("button", name="Traffic + noise").click()
        page.wait_for_timeout(1500)
        shot(page, "live_heatmap.png")

        page.get_by_role("button", name="None", exact=True).click()
        page.get_by_role("button", name="3D room").click()
        page.wait_for_selector(".live3d canvas")
        page.wait_for_timeout(4000)
        shot(page, "live_3d.png")
        page.get_by_role("button", name="Eye level").click()
        page.wait_for_timeout(5000)
        page.locator(".live3d").screenshot(path=str(OUT / "live_3d_eye_level.png"))
        print("saved", OUT / "live_3d_eye_level.png")
        page.get_by_role("button", name="2D plan").click()

        nav(page, "Results")
        page.wait_for_timeout(1500)
        walk = page.get_by_role("button", name="Where do people walk?")
        if walk.count():
            walk.first.click()
            page.wait_for_timeout(1200)
        shot(page, "results_traffic.png")

        nav(page, "Personas")
        page.wait_for_timeout(1200)
        shot(page, "personas.png")

        nav(page, "Live")
        page.wait_for_timeout(800)
        page.locator(".live-summary").screenshot(path=str(OUT / "day_summary.png"))
        print("saved", OUT / "day_summary.png")

        for other in COMPARE:
            run_simulation(page, other)
        nav(page, "Compare")
        page.wait_for_timeout(7000)   # until the "finished" message is gone
        shot(page, "compare.png")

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
