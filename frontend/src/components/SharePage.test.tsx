import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { SharePreview } from '../api'
import { aShare, aSharePreview } from '../test/factories'
import { SharePage } from './SharePage'

/** Joining a household now rewrites data — same-named categories merge into
 *  the sender's and the joiner's limits on them are discarded — so the flow is
 *  two steps: preview, then confirm. These specs pin that the destructive half
 *  is actually shown, and that confirming redeems the code the summary was
 *  built from rather than whatever is in the field. */

function renderPage(
  overrides: {
    preview?: SharePreview | null
    onJoinWithCode?: (code: string) => Promise<boolean>
  } = {},
) {
  // `in` rather than `??`: a deliberate `preview: null` means "rejected code"
  // and must not fall back to a successful preview.
  const preview: SharePreview | null =
    'preview' in overrides ? (overrides.preview ?? null) : aSharePreview()
  const onPreviewShare = vi.fn(async () => preview)
  const onJoinWithCode = vi.fn(overrides.onJoinWithCode ?? (async () => true))
  render(
    <SharePage
      open
      onClose={vi.fn()}
      share={null}
      onPreviewShare={onPreviewShare}
      onLeaveShare={vi.fn()}
      invite={null}
      inviteStatus="idle"
      shareError={null}
      onCreateInvite={vi.fn(async () => true)}
      onCancelInvite={vi.fn()}
      onJoinWithCode={onJoinWithCode}
    />,
  )
  return { onPreviewShare, onJoinWithCode }
}

/** Walks the no-share screen to the code field and submits one. */
async function submitCode(code: string) {
  await userEvent.click(screen.getByRole('button', { name: /have a code/i }))
  await userEvent.type(screen.getByRole('textbox', { name: /enter the code/i }), code)
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
}

describe('SharePage join flow', () => {
  it('previews instead of joining when the code is submitted', async () => {
    const { onPreviewShare, onJoinWithCode } = renderPage()

    await submitCode('12345678')

    expect(onPreviewShare).toHaveBeenCalledWith('12345678')
    // The whole point of the step: nothing is redeemed yet.
    expect(onJoinWithCode).not.toHaveBeenCalled()
  })

  it('shows what merges, what limits are lost, and what is kept', async () => {
    renderPage({
      preview: aSharePreview({
        merged: [{ name: 'Groceries', preTax: false }],
        limitsReplaced: [{ name: 'Groceries', yours: '300.00', theirs: '400.00' }],
        kept: [{ name: 'Hobbies', preTax: false }],
      }),
    })

    await submitCode('12345678')

    expect(screen.getByText(/Bea Rivera/)).toBeInTheDocument()
    expect(screen.getByText(/Merged by name/)).toBeInTheDocument()
    expect(screen.getByText(/Your limits are replaced by theirs/)).toBeInTheDocument()
    // The actual numbers, because "your limits change" without them is not
    // informed consent.
    expect(screen.getByText(/\$300\.00\s*→\s*\$400\.00/)).toBeInTheDocument()
    expect(screen.getByText(/Kept as they are/)).toBeInTheDocument()
    expect(screen.getByText('Hobbies')).toBeInTheDocument()
  })

  it('says "no limit" when the partner has none on a merged category', async () => {
    renderPage({
      preview: aSharePreview({
        merged: [{ name: 'Groceries', preTax: false }],
        limitsReplaced: [{ name: 'Groceries', yours: '300.00', theirs: null }],
      }),
    })

    await submitCode('12345678')

    // The caller's cap still goes, which is the part a null could read as
    // "nothing happens".
    expect(screen.getByText(/\$300\.00\s*→\s*no limit/)).toBeInTheDocument()
  })

  it('omits the lossy section entirely when no limits are affected', async () => {
    renderPage({ preview: aSharePreview({ merged: [{ name: 'Groceries', preTax: false }] }) })

    await submitCode('12345678')

    expect(screen.queryByText(/Your limits are replaced/)).not.toBeInTheDocument()
  })

  it('redeems the previewed code when the user confirms', async () => {
    const { onJoinWithCode } = renderPage()

    await submitCode('12345678')
    await userEvent.click(screen.getByRole('button', { name: 'Join household' }))

    expect(onJoinWithCode).toHaveBeenCalledWith('12345678')
  })

  it('redeems nothing when the user cancels the preview', async () => {
    const { onJoinWithCode } = renderPage()

    await submitCode('12345678')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onJoinWithCode).not.toHaveBeenCalled()
    // Back to the code field, with the code still there to correct or resend.
    expect(screen.getByRole('textbox', { name: /enter the code/i })).toHaveValue('12345678')
  })

  it('stays on the code field when the code is rejected', async () => {
    renderPage({ preview: null })

    await submitCode('00000000')

    // `shareError` carries the reason; the field must not be cleared, and the
    // confirmation must not appear for a code that was never valid.
    expect(screen.queryByRole('button', { name: 'Join household' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /enter the code/i })).toHaveValue('00000000')
  })

  it('offers nothing to configure on an active share', async () => {
    render(
      <SharePage
        open
        onClose={vi.fn()}
        share={aShare()}
        onPreviewShare={vi.fn(async () => null)}
        onLeaveShare={vi.fn()}
        invite={null}
        inviteStatus="idle"
        shareError={null}
        onCreateInvite={vi.fn(async () => true)}
        onCancelInvite={vi.fn()}
        onJoinWithCode={vi.fn(async () => true)}
      />,
    )

    // The You/Partner/Both picker is gone with the budget-owner concept. A
    // share shows who it is with and how to leave, and nothing else.
    expect(screen.getByText(/Sharing with/)).toBeInTheDocument()
    expect(screen.queryByText(/Budgets and categories shown/)).not.toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })
})
