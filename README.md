# Trendyol Seller Campaign Automation

A local, browser-based automation tool for managing product participation in Trendyol Partner campaigns. It helps a seller filter products, evaluate campaign pricing against a target, process campaign pages in safe batches, and resume long-running jobs without repeatedly inspecting the same products.

> **Important:** This is an unofficial seller-side tool and is not affiliated with, endorsed by, or maintained by Trendyol. Trendyol can change its pages and rules at any time. The seller remains responsible for prices, campaign eligibility, legal compliance, and every final submission.

## What the project does

The application opens Trendyol Partner in a persistent Playwright browser and provides a local control panel at `http://localhost:5173`. The seller can define product templates, keywords, category paths, commission rules, target prices, tolerances, and campaign links. The automation then navigates the real Partner UI and performs the repetitive work.

The main target-campaign workflow is designed around this priority:

1. Normal/all-country campaigns
2. Advantageous-price campaigns
3. Trendyol Plus campaigns
4. Micro-export campaigns, evaluated last because their discounted price applies to export customers while the Turkish price can remain unchanged

The program calculates whether a product can finish near the requested customer price, within the configured tolerance. It ignores the seller/Trendyol discount contribution split because that split does not change the seller's selection workflow.

## Main features

- Local web control panel with live logs and stop controls
- Reusable templates for product type, included/excluded keywords, category path, commission bands, target price, tolerance, and campaign IDs
- Exact hierarchical category selection through Trendyol's cascading hover menus, followed by the required **Filter** action
- Campaign type detection from the campaign page, with a per-ID cache for rotating campaign URLs
- Percentage, fixed-amount, threshold, quantity, Plus, advantageous-price, and micro-export campaign rule parsing
- Product-level and variant-level inspection instead of evaluating only the first visible product
- Public product-detail price checks when the campaign table's “customer sees” price is incomplete or misleading
- Per-campaign product/variant memory so already inspected entries are skipped inside the same campaign
- Memory reset when moving to a different campaign, so each campaign is evaluated independently
- Resume from the last processed page after a 350-product batch
- Support for Trendyol's two approval layouts:
  - black **Maximum Price and Submit for Approval** workflow
  - orange **Submit Selected for Approval** / direct approval workflow
- Automatic 350-product batching, post-submit waiting, re-opening, and verification before continuing
- Safe stop when submission success cannot be verified, preventing accidental duplicate submission
- Commission rate-card and badge workflows
- Coupon selection, coupon creation, and basket-discount creation workflows
- CSV reporting, logs, cache, and progress data organized under `veriler/`
- Chrome/Edge executable fallback to reduce Playwright `spawn EPERM` launch failures on Windows

## Operating modes

| Mode | Purpose | Price-changing behavior |
| --- | --- | --- |
| Target campaign | Selects products whose calculated campaign result is close to the target price | Does not manually type a price into normal selection fields; Trendyol's own maximum-price approval action may update prices according to the campaign UI |
| Commission / rate card | Reads commission offers and calculates the required price from commission bands | Can be run as report-only; review settings before enabling any update action |
| Badge | Evaluates products for Trendyol pricing badges | Depends on selected settings |
| Coupon selection | Finds products suitable for a coupon threshold and tolerance | Selection/report workflow |
| Coupon creation | Creates a coupon and selects matching products | Creates marketplace data when confirmation is enabled |
| Basket discount creation | Creates a basket promotion and selects matching products | Creates marketplace data when confirmation is enabled |

Use dry-run/report-only settings first whenever you change a template, campaign type, or selector.

## How campaign evaluation works

For every campaign, the automation reads the campaign title and detail text, identifies its rule, then evaluates each product and variant. Examples include:

- `350 TL'ye %5 indirim`: apply 5% when the threshold is satisfied
- `500 TL'ye 50 TL indirim`: subtract a fixed amount when eligible
- `2 al sepette %10 indirim`: quantity-based basket rule
- `Trendyol Plus müşterilerine özel ek %5`: Plus-only result
- `Mikro ihracata özel sepette %25`: export-customer result, evaluated after domestic campaigns

The target is accepted when the calculated final customer price is within the configured percentage tolerance. Campaign formulas and eligibility still depend on the text and controls exposed by Trendyol; the tool does not call an official campaign API.

## Requirements

- Windows 10 or Windows 11
- Node.js 18 or newer (current LTS recommended)
- Google Chrome or Microsoft Edge
- A Trendyol Partner seller account
- Interactive login access, including any CAPTCHA or two-factor authentication Trendyol requests

## Installation

```powershell
git clone https://github.com/stardust07a/trendyol-campaign-automation.git
cd trendyol-campaign-automation
npm install
Copy-Item config.example.json config.json
npm start
```

On Windows, `BASLAT.bat` is the easiest launcher. It installs dependencies when necessary, starts the local panel, and writes the latest log to `veriler/loglar/son-log.txt`.

The browser opens with a persistent local profile. Sign in to Trendyol Partner manually on the first run. Never share or commit the `tarayici-profili` directory; it may contain an authenticated seller session.

## Typical workflow

1. Start the panel and open `http://localhost:5173`.
2. Open **Settings** and create or select a product template.
3. Enter the exact category path shown by Trendyol, for example `Giyim > Üst Giyim > T-Shirt`.
4. Add campaign URLs or IDs and assign/verify their types.
5. Set the target price and tolerance.
6. Start with dry-run/report mode and review the log/output.
7. Enable automatic approval only after validating the template on a small campaign.
8. Keep the terminal and browser open until the run finishes or safely stops.

For a 350-product batch, the application submits the selected products, waits approximately 90 seconds, reopens the same campaign, verifies that the selection was consumed, and resumes from its saved page. If verification is ambiguous, it stops instead of submitting the same batch again.

## Project structure

| Path | Responsibility |
| --- | --- |
| `server.js` | Local HTTP panel, configuration API, live logs, and mode dispatcher |
| `panel.html` | User interface and template/settings management |
| `hedefKampanya.js` | Target-price campaign parsing, product evaluation, batching, memory, and approval logic |
| `otomasyon.js` | General campaign-selection engine |
| `secimOrtak.js` | Shared product, category, price, and selection helpers |
| `rateCard.js` | Commission rate-card and badge processing |
| `kupon.js` | Coupon-oriented product evaluation |
| `kuponOlustur.js` | Coupon creation workflow |
| `indirimOlustur.js` | Basket-discount creation workflow |
| `tarayiciBaslat.js` | Persistent Playwright browser launcher and Chrome/Edge fallback |
| `klasorler.js` | Runtime data-directory management |
| `kaliplar.json` | Saved reusable product templates |
| `komisyonKurallari.json` | Commission-band rules |
| `kurallar.json` | Shared filtering/pricing rules |
| `config.example.json` | Safe example configuration; copy it to local `config.json` |
| `veriler/` | Local reports, logs, caches, campaign memory, and resume state |

## Runtime data and privacy

The repository intentionally excludes:

- `tarayici-profili/`: cookies, login state, local browser data
- `config.json`: current seller-specific settings and live campaign links
- `veriler/raporlar/`: generated CSV files
- `veriler/loglar/`: operational logs
- `veriler/hafiza/`: caches, processed-product memory, campaign-type cache, and resume pages
- `otomasyon/`: an old local backup copy

Do not remove these ignore rules before checking their contents. Logs and reports can contain product identifiers, prices, barcodes, and operational details.

## The hardest problems and how they were solved

### 1. Playwright failed with `spawn EPERM`

Windows sometimes prevented Playwright's bundled Chromium from starting, especially when a profile was locked or security software blocked the executable. The launcher now tests suitable browser executables, uses the persistent profile carefully, and falls back between installed Chrome/Edge and Playwright Chromium. A browser profile must still be used by only one running process.

### 2. Trendyol categories are multi-level hover menus

The category control is not a normal select element. Each level appears only after hovering the previous level. The automation now opens the category control, matches each exact path segment, hovers through all levels, clicks the final category, and then clicks **Filter**. It retries and safely skips the campaign when the category cannot be confirmed.

### 3. Only the first product was being inspected

Campaign rows contain a parent product plus variant rows hidden behind an expander. The workflow now expands each product, inspects every relevant variant, and uses per-campaign identifiers to avoid reopening the same entry during pagination or recovery.

### 4. The table price was not always the real final price

The “customer sees” value can omit another active discount. Relying on it could produce the wrong target-price decision. The automation can open the public product detail and read the effective price before evaluating campaign formulas, while caching the result to reduce repeated page loads.

### 5. Trendyol uses different approval controls

Some campaigns expose the black maximum-price button and require the **Selected Products** radio option; others use orange direct-approval buttons. The program detects both layouts, enforces the 350-product limit, chooses the correct control, and records the submission path in the log.

### 6. A click did not prove that approval finished

The page can remain visually unchanged while Trendyol processes a large batch. Immediate navigation created duplicate-submission risk. The workflow now waits about 90 seconds, reopens the campaign, checks selection/counter state, and continues only when completion is verified. Ambiguous state causes a safe stop.

### 7. Large campaigns wasted time after every batch

Earlier runs restarted from the first page and re-opened already inspected products. Progress is now stored per campaign: processed variants are skipped and the last page is restored after a batch. Starting a new campaign creates a separate memory scope.

### 8. Campaign IDs rotate while campaign logic stays similar

New campaign periods usually produce new URLs/IDs. The settings accept new links, the page text is used to detect the campaign type, and that result is cached by campaign ID. Manual type assignment remains available when Trendyol wording is ambiguous.

### 9. Reports and caches cluttered the project root

Generated artifacts were moved into `veriler/raporlar`, `veriler/loglar`, and `veriler/hafiza`. Source code and runtime data are now clearly separated.

## Known limitations and what is not included

- No official Trendyol API integration; this project automates the web interface.
- No guarantee that selectors survive a Trendyol UI update.
- No cloud or serverless deployment support. A headed browser, persistent local login, and long-running process make Vercel-style hosting unsuitable.
- No multi-user authentication, role system, central database, or encrypted secret vault.
- No CAPTCHA or two-factor authentication bypass.
- No guarantee that every newly worded campaign formula is detected correctly; review unknown campaigns manually.
- Local JSON state is intended for one operator and one active run, not concurrent workers.
- There is no comprehensive automated test suite for the live Trendyol UI.
- Automatic approval is intentionally conservative: uncertain success stops the run and requires operator review.

## Safety recommendations

- Keep the GitHub repository private unless all seller-specific information has been removed.
- Run one automation/browser instance at a time.
- Test every new campaign family in dry-run mode.
- Review generated reports before enabling confirmation.
- Stop and inspect the page when the log says completion could not be verified.
- Back up templates and rules, but never back up the authenticated browser profile to a public service.

## License

No open-source license is granted by default. All rights are reserved by the repository owner.
