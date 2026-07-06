# 🍋‍🟩 Key Lime CEO Dashboard

A one-page CEO dashboard for a solopreneur web studio. Goals up top, money and
pipeline below, a burnout guardrail at the bottom — updated through a guided
10-minute weekly check-in.

**Live app:** https://alyssa-keylimeweb.github.io/ceo-dashboard/

- This repo is **public** (required for free GitHub Pages hosting) and contains
  **code only** — no business numbers.
- Your data lives in the **private** repo
  [`ceo-dashboard-data`](https://github.com/alyssa-keylimeweb/ceo-dashboard-data)
  as a single `data.json`. Every save is a git commit, so history is automatic.

## One-time setup on each device (~2 minutes)

The app needs a GitHub token to read/write your private data repo. Do this once
on your laptop and once on your phone:

1. Open https://github.com/settings/personal-access-tokens/new
   (GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token)
2. Fill in:
   - **Token name:** `ceo-dashboard` (or `ceo-dashboard-phone`)
   - **Expiration:** 1 year (custom)
   - **Repository access:** *Only select repositories* → `ceo-dashboard-data`
   - **Permissions → Repository permissions → Contents:** **Read and write**
     (leave everything else at "No access")
3. Generate, copy the token (starts with `github_pat_`)
4. Open the dashboard → **⚙ Settings** → paste the token → Save

The token is stored only in that device's browser storage — never in any repo.

### Put it on your phone's home screen

Open the live URL in Safari (iPhone) or Chrome (Android) → Share →
**Add to Home Screen**. It installs like an app, full screen, one tap away.

## The rhythm (this is what makes it work)

| Cadence | Time | What |
|---|---|---|
| **Weekly** (Fri or Sun night) | ~10 min | Tap **✓ Weekly check-in**. Hours + energy, next week's top 3, month-to-date numbers from Moxie/Stripe, project flags. |
| **Monthly** (1st of month) | ~20 min | Same check-in, but look harder: profit, close rate, which lead source produced. |
| **Quarterly** | ~1 hr | Edit the Focus card: reset the 90-day priorities. Prune any metric you never look at. |

## Where the numbers come from

| Metric | Source |
|---|---|
| Revenue, owner pay | Stripe / bank |
| A/R (invoiced, unpaid, overdue) | Moxie → Invoices |
| Expenses, cash on hand | Bank / bookkeeping |
| Leads, calls, proposals | Moxie pipeline + inbox |
| Email list | Your email tool |

## Tech notes

Plain HTML/CSS/JS — no framework, no build step, nothing to maintain. Data sync
uses the GitHub Contents API directly from the browser. If sync ever fails, the
app keeps working from the device's local copy and shows a red "sync failed"
status; your data is also downloadable anytime via Settings → Download JSON.

To run locally: open `index.html` in a browser, or `python -m http.server` in
this folder.
