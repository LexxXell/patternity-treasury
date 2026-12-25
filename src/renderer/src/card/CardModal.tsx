import { useEffect, useState } from 'react'
import { MAX_DESIGN_LENGTH } from '../../../shared/constants'
import type { CardDesign } from '../../../shared/types'
import { Copy, Field, Modal, Notice, Result } from '../components'
import { call, useAction, useTreasury } from '../lib'
import { CARD_HEIGHT, CARD_WIDTH, DEFAULT_DESIGN, renderCard, type Card } from './render'

/** A link as a picture with a QR code, to be saved, copied or redesigned */
export default function CardModal (props: { title: string, url: string, isPublic: boolean, onClose: () => void }) {
  const view = useTreasury()
  const stored = view.sharing.card
  const [design, setDesign] = useState<CardDesign>(stored ?? DEFAULT_DESIGN)
  const [editing, setEditing] = useState(false)
  const [card, setCard] = useState<Card | null>(null)
  const [error, setError] = useState<string | null>(null)
  const action = useAction()
  const { name } = view.treasury
  const { network } = view
  const { url, isPublic } = props
  const changed = design.html !== (stored ?? DEFAULT_DESIGN).html || design.css !== (stored ?? DEFAULT_DESIGN).css
  const tooLong = design.html.length + design.css.length > MAX_DESIGN_LENGTH

  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      renderCard(design, { treasury: name, kind: isPublic ? 'Public treasury' : 'Private link', link: url, network: network === 'testnet' ? 'Testnet' : '' })
        .then(result => { if (current) { setCard(result); setError(null) } }, (failure: Error) => { if (current) { setCard(null); setError(failure.message) } })
    }, editing ? 250 : 0)

    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [design, name, network, url, isPublic, editing])

  const save = async (): Promise<string | undefined> => {
    if (card == null) {
      return
    }

    const saved = await call('card.save', { kind: isPublic ? 'public' : 'private', png: new Uint8Array(await card.png.arrayBuffer()) })

    return saved != null ? `Saved to ${saved.path}` : undefined
  }
  const copy = async (): Promise<string | undefined> => {
    if (card == null) {
      return
    }

    await navigator.clipboard.write([new ClipboardItem({ 'image/png': card.png })])

    return 'The picture is in the clipboard, paste it into a message'
  }
  const store = async (next: CardDesign | null): Promise<string> => {
    await call('card.setDesign', { design: next })
    setDesign(next ?? DEFAULT_DESIGN)

    return next != null ? 'The design is saved on this computer, for all links of this treasury' : 'The Patternity design is back'
  }
  const usable = card?.readable === true && error == null && !action.busy

  return (
    <Modal title={props.title} kind={editing ? 'editor' : undefined} onClose={props.onClose} footer={
      <>
        <button type='button' className='ghost' onClick={() => setEditing(!editing)}>{editing ? 'Hide the design' : 'Design…'}</button>
        <span className='grow' />
        <button type='button' disabled={!usable} onClick={() => { void action.run(copy) }}>Copy picture</button>
        <button type='button' className='primary' disabled={!usable} onClick={() => { void action.run(save) }}>Save picture…</button>
      </>
    }>
      <div className={editing ? 'card-editor' : 'stack'}>
        <div className='stack'>
          <div className='card-preview' style={{ aspectRatio: `${CARD_WIDTH} / ${CARD_HEIGHT}` }}>{card != null && <img src={card.url} alt='Picture with the QR code' />}</div>
          <div className='row link-row'><span className='mono wrap select grow' aria-label='Link'>{url}</span><Copy value={url} label='Copy link' /></div>
        </div>
        {editing && (
          <div className='stack'>
            <Field label='HTML' hint='{{qr}}, {{link}}, {{treasury}}, {{kind}}, {{network}} and {{mark}} are filled in'><textarea className='mono' rows={11} spellCheck={false} value={design.html} onChange={event => setDesign({ ...design, html: event.target.value })} /></Field>
            <Field label='CSS' hint={`The picture is ${CARD_WIDTH} by ${CARD_HEIGHT} pixels. Scripts do not run and nothing loads from the internet, put own pictures in as data: addresses`}><textarea className='mono' rows={13} spellCheck={false} value={design.css} onChange={event => setDesign({ ...design, css: event.target.value })} /></Field>
            <div className='row end'>
              <button type='button' className='ghost' disabled={action.busy || (stored == null && !changed)} onClick={() => { void action.run(async () => await store(null)) }}>Back to Patternity</button>
              <button type='button' disabled={action.busy || !changed || tooLong || error != null || card?.readable !== true} onClick={() => { void action.run(async () => await store(design)) }}>Save design</button>
            </div>
          </div>
        )}
      </div>
      {error != null && <Notice tone='bad'>{error}</Notice>}
      {tooLong && <Notice tone='bad'>The design is too long, {MAX_DESIGN_LENGTH / 1000} thousand characters are allowed.</Notice>}
      {card?.readable === false && error == null && <Notice tone='bad'>The code can not be scanned in this design. It has to be large, whole and dark on a light background.</Notice>}
      <Result action={action} />
      <Notice tone={isPublic ? 'info' : 'warn'}>{isPublic ? 'Everyone may have this link and the picture. The link stays the same.' : 'Whoever has this link or the picture sees the whole treasury. Send it only to people who may see everything.'}</Notice>
    </Modal>
  )
}
