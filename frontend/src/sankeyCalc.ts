import { cents } from './format'
import type { Budget, Category, Income } from './api'

export type FlowNode = { name: string; colorClass: string }
export type FlowLink = { source: number; target: number; value: number }
export type FlowData = { nodes: FlowNode[]; links: FlowLink[] }

/** Apple's 12 system colours, in HIG's own documented order — see index.css's
 *  --color-chart-* tokens. Assigned round-robin per node so distinct income
 *  sources and categories are each a distinct hue, the way a calendar app
 *  gives every calendar its own color rather than a status color. "More than
 *  enough" for realistic category counts (the seed data ships 7); a 13th
 *  category in the same month reuses chart-red rather than erroring — not
 *  ideal, but Apple's own palette tops out at 12 too. */
export const CHART_PALETTE = [
  'fill-chart-red',
  'fill-chart-orange',
  'fill-chart-yellow',
  'fill-chart-green',
  'fill-chart-mint',
  'fill-chart-teal',
  'fill-chart-cyan',
  'fill-chart-blue',
  'fill-chart-indigo',
  'fill-chart-purple',
  'fill-chart-pink',
  'fill-chart-brown',
]

/** Builds the Money Flow Sankey's {nodes, links} from data the dashboard
 *  already holds for the month in view — same reasoning as `spendByCategory`:
 *  one bounded month is cheap to reshape client-side, not worth a round trip.
 *
 *  Values are in integer cents throughout, matching `budgetRows`/`spent` —
 *  never the dollar `sumMoney` totals Dashboard.tsx shows in its header,
 *  which would mean converting back and forth and risking float drift. */
export function buildMoneyFlowData(
  incomes: Income[],
  budgetRows: { category: Category; spent: number; budget: Budget | undefined }[],
  uncategorised: number,
  preTaxRows: { category: Category; spent: number }[],
  preTaxUncategorised: number,
  labelFor: (c: Category) => string,
): FlowData {
  const nodes: FlowNode[] = []
  const links: FlowLink[] = []

  const incomeEntries = incomes.map((i) => ({ name: i.source, value: cents(i.amount) })).filter((e) => e.value > 0)
  const totalIncomeCents = incomeEntries.reduce((sum, e) => sum + e.value, 0)

  // Uncategorised is a sentinel bucket, not a real category identity (see
  // budgetCalc.ts) — it keeps the neutral tone rather than taking a palette
  // slot, same as it gets no accent treatment in the Budgets view either.
  const spendEntries: { name: string; value: number }[] = budgetRows
    .filter((r) => r.spent > 0)
    .map((r) => ({ name: labelFor(r.category), value: r.spent }))
  const uncategorisedEntry = uncategorised > 0 ? { name: 'Uncategorised', value: uncategorised } : null
  const totalSpendCents = spendEntries.reduce((sum, e) => sum + e.value, 0) + (uncategorisedEntry?.value ?? 0)

  // Pre-tax arrives as its own argument rather than folded into `budgetRows`:
  // the net and pre-tax arithmetic must not share a code path, or the next
  // change to one silently moves the other. Same reason useDashboard derives
  // `netTransactions` once.
  const preTaxEntries: { name: string; value: number }[] = preTaxRows
    .filter((r) => r.spent > 0)
    .map((r) => ({ name: labelFor(r.category), value: r.spent }))
  if (preTaxUncategorised > 0) preTaxEntries.push({ name: 'Uncategorised', value: preTaxUncategorised })
  const totalPreTaxCents = preTaxEntries.reduce((sum, e) => sum + e.value, 0)

  if (totalIncomeCents === 0 && totalSpendCents === 0 && totalPreTaxCents === 0) return { nodes, links }

  // ---------------------------------------------------------------------
  // Pre-tax goes first, and the order is load-bearing rather than tidy:
  // MoneyFlowChart passes `sort={false}`, so each column's vertical order is
  // exactly this array's order. Emitting these nodes before the hub and the
  // income sources is what puts the pre-tax flow *above* the net income and
  // spending rows.
  //
  // Its links **bypass the hub entirely** — that is the whole point. This is
  // money that was earned and committed without ever passing through
  // take-home, so routing it through the pool everything else is spent out of
  // would re-merge exactly what the flag exists to separate. It cannot hang
  // off an income source either: those carry *net* amounts, and with two of
  // them nothing knows which paycheck a deduction came out of. And there is
  // no "Gross" node to hang it off, because gross is genuinely unknown here —
  // withheld tax is missing, so net + pre-tax is not it.
  //
  // recharts lays the skip out by itself: a node with no incoming links sits
  // at depth 0, and `align: 'justify'` (its default) pushes any node with no
  // outgoing links to the last column, so the link spans the hub's column.
  //
  // The node takes a fixed fill rather than a CHART_PALETTE slot: like the
  // hub, it is structure, not one of the entities the palette exists to tell
  // apart. Its destinations get palette hues from their own pass below.
  let preTaxIndex = -1
  if (totalPreTaxCents > 0) {
    preTaxIndex = nodes.push({ name: 'Pre-tax', colorClass: 'fill-label-secondary' }) - 1
  }

  // Conditional, unlike before: a month with pre-tax deductions and nothing
  // else has nothing flowing into or out of a hub, and an empty one would lay
  // out as a dangling zero-value node.
  let hubIndex = -1
  if (totalIncomeCents > 0 || totalSpendCents > 0) {
    // No income this month: there's nothing to label a hub "Income" for, so it
    // becomes a plain "Spending" root instead of a dangling zero-value node —
    // every node still needs at least one link to lay out.
    const hubName = totalIncomeCents > 0 ? 'Income' : 'Spending'
    hubIndex = nodes.push({ name: hubName, colorClass: 'fill-success' }) - 1
  }

  // The income side gets its own pass through the palette from the top rather
  // than sharing a counter with the spend side — the two sit at opposite
  // depths, so there is no risk of them being compared by colour, only within
  // their own side (where it matters: two categories should never match).
  incomeEntries.forEach((entry, i) => {
    const idx = nodes.push({ name: entry.name, colorClass: CHART_PALETTE[i % CHART_PALETTE.length] }) - 1
    links.push({ source: idx, target: hubIndex, value: entry.value })
  })

  // Pre-tax destinations and net spend categories **share one counter**,
  // because unlike income-vs-spend they land in the *same* terminal column —
  // giving each its own pass from the top would put "Pre-tax Retirement" and
  // the largest spend category in identical red, side by side, which is the
  // one collision this palette exists to prevent. Uncategorised is a sentinel
  // bucket rather than a category identity (see budgetCalc.ts), so it keeps
  // the neutral tone and consumes no slot.
  let terminalHue = 0
  const nextHue = () => CHART_PALETTE[terminalHue++ % CHART_PALETTE.length]

  // Before the net spend nodes, for the same ordering reason as above: these
  // are the terminal column's topmost rows.
  preTaxEntries.forEach((entry) => {
    const colorClass = entry.name === 'Uncategorised' ? 'fill-label-tertiary' : nextHue()
    const idx = nodes.push({ name: entry.name, colorClass }) - 1
    links.push({ source: preTaxIndex, target: idx, value: entry.value })
  })

  spendEntries.forEach((entry) => {
    const idx = nodes.push({ name: entry.name, colorClass: nextHue() }) - 1
    links.push({ source: hubIndex, target: idx, value: entry.value })
  })
  if (uncategorisedEntry) {
    const idx = nodes.push({ name: uncategorisedEntry.name, colorClass: 'fill-label-tertiary' }) - 1
    links.push({ source: hubIndex, target: idx, value: uncategorisedEntry.value })
  }

  // Net income minus net spend only. A pre-tax contribution is savings in
  // life, but it is already drawn as its own terminal flow above — counting it
  // here as well would show the same money twice.
  if (totalIncomeCents > totalSpendCents) {
    const idx = nodes.push({ name: 'Savings', colorClass: 'fill-success' }) - 1
    links.push({ source: hubIndex, target: idx, value: totalIncomeCents - totalSpendCents })
  }
  // Known v1 limitation: if spend > income, link values simply don't balance
  // at the hub — recharts/d3-sankey lays out whatever is given, it doesn't
  // enforce flow conservation. No "overspent" node for the deficit; the
  // Budgets view already shows "$X over" per category, so that number isn't
  // lost, just not reconciled into this diagram yet. The pre-tax bypass does
  // not add to this: it never touches the hub, so it balances exactly.

  return { nodes, links }
}
