import { useEffect, useRef, useState } from 'react'
import { ResponsiveContainer, Sankey, Tooltip, type SankeyNode, type SankeyNodeProps } from 'recharts'
import { formatMoney } from '../format'
import type { FlowData } from '../sankeyCalc'

/** Only file in the app that imports recharts — Dashboard.tsx lazy-loads it
 *  so the Budgets/List views never pay for this dependency's bundle size. */

type FlowNodePayload = SankeyNode & { colorClass: string }

// recharts paints nodes/links from a bare default palette with no theme
// provider wired up, so every colour here is explicit — same tokens as the
// rest of the app, not recharts' own blue/grey defaults.
function FlowNode({ x, y, width, height, payload }: SankeyNodeProps) {
  const node = payload as FlowNodePayload
  // A node with nothing flowing out of it (a category, Savings, Uncategorised)
  // is the rightmost thing on its row, so its label reads better to the left;
  // everything else (income sources, the hub) labels to the right.
  const isTerminal = node.targetLinks.length === 0
  const labelX = isTerminal ? x - 8 : x + width + 8
  const anchor = isTerminal ? 'end' : 'start'

  // `value` is d3-sankey's own aggregate for this node (every non-hub node
  // here has exactly one link, so it's just that link's cents) — recharts
  // already computes it during layout, so there's no second pass over the
  // source data needed to label a bar with its amount.
  const valueCents = Number(node.value ?? 0)
  // A sliver this thin isn't worth a second line: nodePadding is a flat gap
  // regardless of how many nodes share the column, so a tiny bar packed in
  // beside others has no real room for an amount under its name without
  // crowding the next node's own label.
  const showValue = height >= 24

  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={2} className={node.colorClass} />
      <text
        x={labelX}
        y={showValue ? y + height / 2 - 8 : y + height / 2}
        textAnchor={anchor}
        dominantBaseline="middle"
        className="fill-label text-caption"
      >
        {node.name}
      </text>
      {showValue && (
        <text
          x={labelX}
          y={y + height / 2 + 8}
          textAnchor={anchor}
          dominantBaseline="middle"
          className="fill-label-secondary text-caption tabular-nums"
        >
          {formatMoney(valueCents / 100)}
        </text>
      )}
    </g>
  )
}

export default function MoneyFlowChart({ data }: { data: FlowData }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = useState(0)

  // The side margins reserve room for the name labels beside the outermost
  // bars. A flat 120px on each side was fine on desktop but, measured
  // against a phone's own width rather than the desktop case it was tuned
  // for, it was eating most of the screen — scaling it to what's actually
  // available keeps labels readable without costing a narrow viewport most
  // of its chart.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const sideMargin = containerWidth === 0 ? 96 : Math.round(Math.max(56, Math.min(120, containerWidth * 0.18)))

  return (
    // Height tracks the viewport instead of a flat 360px, so the chart gets
    // to be "as big as reasonable" on a tall phone or a desktop window alike,
    // capped so it doesn't turn into a wall of mostly-empty chart on an
    // ultra-tall monitor and floored so a short viewport still gets a usable
    // diagram rather than a sliver.
    <div ref={containerRef} className="h-[min(70vh,640px)] min-h-[360px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <Sankey
          data={data}
          node={FlowNode}
          // Flat, low-opacity neutral rather than per-link source-colour theming:
          // that would mean a second JS colour map alongside the Tailwind token
          // classes FlowNode already uses, duplicating the one source of truth.
          link={{ stroke: 'var(--color-label-tertiary)', strokeOpacity: 0.3, fill: 'none' }}
          nodePadding={24}
          // Vertical order follows the `nodes` array instead of d3's
          // crossing-minimising y-sort. That is the only lever recharts
          // exposes for "pre-tax on top": with sort on, the Pre-tax node and
          // its destinations get packed wherever the layout puts them. The
          // cost is that the net side loses crossing-minimisation too, which
          // is acceptable because sankeyCalc emits both columns in a
          // deliberate order already (spend-descending, income in fetch
          // order) — see the ordering comment there before reordering
          // anything in it.
          sort={false}
          margin={{ top: 16, right: sideMargin, bottom: 16, left: sideMargin }}
        >
          <Tooltip
            formatter={(value) => formatMoney(Number(value ?? 0) / 100)}
            separator=": "
            contentStyle={{
              backgroundColor: 'var(--color-surface)',
              border: 'none',
              borderRadius: 'var(--radius-control)',
              boxShadow: 'var(--shadow-card)',
            }}
            itemStyle={{ color: 'var(--color-label)' }}
            labelStyle={{ color: 'var(--color-label-secondary)' }}
          />
        </Sankey>
      </ResponsiveContainer>
    </div>
  )
}
