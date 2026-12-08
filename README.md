# MoneyMap

**Find the money your bank overcharged you, with proof for every peso.**

Colombian bank statements arrive as password-protected PDFs that nobody reads. MoneyMap reads them for you, finds the charges you can claim back (card fees, insurance you never signed up for, purchases deferred to 36 installments, late fees) and gives you a claim that is ready to send, citing the exact statement line and page behind every number.

**[▶ Try the live demo with sample data](https://moneymap-mocha-three.vercel.app/?demo)** · no sign-up, no real data

[Leer en español](docs/README.es.md)

![Home: money you can claim back](docs/screenshots/inicio.png)

## Why I built it

I'm a Product Lead, not a full-time engineer. I built MoneyMap to solve my own problem. When I finally read three months of my statements, I found card fees I should never have been charged, and grocery purchases that my bank had deferred to 36 installments at a ~29% effective annual rate, by default.

People in Colombia don't lack apps that chart their spending: banks already do that for free. What nobody offers is someone on the customer's side who reads the fine print and gets the money back. So the product is built around one outcome, *money recovered*, rather than around charts.

## What it does

| | |
|---|---|
| **Reads real bank statements** | Opens password-protected PDFs in the browser. Has dedicated parsers for BBVA (savings, credit card, loans), Bancolombia (credit card, savings), Banco de Occidente and Nu. |
| **Proves every number** | Each figure links back to the statement, the page and the raw line it came from. Each statement is reconciled against the bank's own totals (opening + movements = closing balance). |
| **Finds what to claim** | Handling fees, card insurance, default installment deferrals, late interest and recurring subscriptions, with the amount at stake for each. |
| **Writes the claim** | A ready-to-send text and an evidence table, plus the next steps under Colombian consumer rules (15 business days, Financial Consumer Ombudsman, Superfinanciera). Tracks each claim from *to claim* to *refunded*. |
| **Doesn't double count** | Card payments, transfers between your own accounts and investments are not counted as spending. An installment purchase that shows up on several statements is counted once. |
| **Learns your corrections** | Merchants are normalized across banks ("COMPRA EN MERCAR…" and "MERCAR…" are the same store). Recategorizing a merchant once applies to future statements. |

<table>
<tr>
<td width="50%"><img src="docs/screenshots/reclamo.png" alt="Claim ready to send, with evidence table"><br><sub><b>Ready-to-send claim</b> with every charge, its statement and page.</sub></td>
<td width="50%"><img src="docs/screenshots/trazabilidad.png" alt="Traceability: raw statement line behind each charge"><br><sub><b>"Where does this come from?"</b> shows the raw PDF line behind each number.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/gastos.png" alt="Monthly spending by category and merchant"><br><sub><b>Monthly view</b> by category and merchant, across banks.</sub></td>
<td width="50%"><img src="docs/screenshots/importar.png" alt="Import: statement password and PDFs"><br><sub><b>Import:</b> enter the PDF password once and drop several statements.</sub></td>
</tr>
</table>

## How it works

```mermaid
flowchart LR
  A[Bank PDF<br/>password-protected] -->|pdf.js in the browser| B[Text lines]
  B --> C{Known bank?}
  C -->|yes| D[Dedicated parser<br/>+ reconciliation]
  C -->|no / doesn't reconcile| E[AI reader<br/>anonymized lines only]
  E --> F[Judge: every amount must appear<br/>in the cited line, totals must add up]
  D --> G[Normalized transactions<br/>kind · category · merchant]
  F --> G
  G --> H[Findings + claims]
  G --> I[Monthly summary]
```

**Key decisions**

- **Local-first.** PDFs are decrypted and parsed in the browser, and data lives in the user's device. Nothing about a person's finances touches a server unless they opt into the AI reader or the forwarding inbox.
- **Deterministic first, AI second.** Hand-written parsers are free, private and exact. The LLM is a fallback for unknown banks, and its output is never trusted on its own: a *judge* only accepts a movement whose amount is literally present in the line it cites, and only marks a statement as verified when the bank's totals add up.
- **Anonymize before sending.** The AI only receives lines with names, emails, ID numbers, addresses and account numbers masked.
- **Claims are product, not a feature.** The home screen leads with recoverable money, and the amounts are deliberately conservative: an installment purchase or a mandatory loan insurance is not shown as "money you can get back".

## Stack

Next.js (App Router) · React · pdf.js · Node test runner · GitHub Actions · Vercel. The AI reader is optional (Anthropic API, structured output). The forwarding inbox is optional too (Postmark inbound + Upstash Redis).

## Quality

- **38 automated tests** run on every push. They cover each parser, reconciliation, the AI judge (with a simulated model), claims, encrypted backup and the demo dataset.
- **Every bank format has a synthetic fixture** in `tests/fixtures/` with invented data, so a parser change that breaks a format fails CI before reaching users.
- No real personal data lives in the repo.

## Status

Working MVP that I use with my own statements. Now validating with 10 users; the plan is in [`docs/validacion.md`](docs/validacion.md). The question it has to answer: **do people actually send the claim?**

Next up:
- real-time capture from bank alert emails;
- monthly budgets with pace alerts;
- reconciling those alerts against the monthly statement.

## Run it locally

```bash
npm install
npm run dev        # http://localhost:3000  (add ?demo for sample data)
npm test
```

Optional features (Gmail import, AI reader, forwarding inbox) are configured with the variables in `.env.example`. Setup steps are in the [Spanish README](docs/README.es.md).

---

Built by [Paola Monsalve](https://github.com/PaoQuantum), Product Lead · Cali, Colombia.
