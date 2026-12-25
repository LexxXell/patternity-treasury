import { useState } from 'react'
import type { ProjectView } from '../../../shared/types'
import { Badge, Card, Empty, Field, FormModal, Money, ProjectGlyph } from '../components'
import { Icon } from '../icons'
import { call, plural, useTreasury } from '../lib'

export function Projects (props: { onOpen: (id: string | null) => void, onCreate: () => void }) {
  const view = useTreasury()
  const [archived, setArchived] = useState(false)
  const projects = view.projects.filter(project => archived || !project.archived)
  const hidden = view.projects.filter(project => project.archived).length
  const create = view.readOnly ? null : <button disabled={!view.recovery.complete} onClick={props.onCreate}><Icon name='plus' size={15} />New project</button>

  if (view.projects.length === 0) {
    return <Card><Empty title='No projects yet' action={create}>A project keeps its addresses and coins apart from the others, and can have its own .dash name and reports.</Empty></Card>
  }

  return (
    <>
      <div className='spread'>
        <span className='muted'>{plural(view.projects.length - hidden, 'project')}</span>
        <div className='row'>{hidden > 0 && <label className='check'><input type='checkbox' checked={archived} onChange={event => setArchived(event.target.checked)} />Show archived ({hidden})</label>}{create}</div>
      </div>
      <div className='tiles'>
        {projects.map(project => (
          <button key={project.id} className='card tile' onClick={() => props.onOpen(project.id)}>
            <span className='row'><ProjectGlyph id={project.id} size={34} /><span className='grow'><strong className='ellipsis' style={{ display: 'block' }}>{project.name}</strong><span className='muted fine'>{plural(project.addressCount, 'address', 'addresses')}{(project.dpns?.names ?? []).map(name => ` · ${name}.dash`)}</span></span>
              {project.archived && <Badge>Archived</Badge>}{project.conflict && <Badge tone='bad'>Conflict</Badge>}</span>
            {project.description !== '' && <span className='soft fine clamp'>{project.description}</span>}
            <span className='foot'><Money value={project.totals.balance} /></span>
          </button>
        ))}
      </div>
    </>
  )
}

export function ProjectModal (props: { project?: ProjectView, onClose: () => void, onCreated?: (id: string) => void }) {
  const { project } = props
  const [name, setName] = useState(project?.name ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [website, setWebsite] = useState(project?.website ?? '')
  const submit = async (): Promise<void> => {
    if (project != null) {
      await call('project.update', { id: project.id, name, description, website, archived: project.archived })
    } else {
      const id = await call('project.create', { name, description, website })
      props.onCreated?.(id)
    }
  }

  return (
    <FormModal title={project != null ? 'Edit project' : 'New project'} submit={project != null ? 'Save' : 'Create project'} disabled={name.trim() === ''} onClose={props.onClose} onSubmit={submit}>
      <Field label='Name'><input value={name} maxLength={100} autoFocus onChange={event => setName(event.target.value)} /></Field>
      <Field label='Website'><input value={website} placeholder='https://' maxLength={500} onChange={event => setWebsite(event.target.value)} /></Field>
      <Field label='Description'><textarea rows={3} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
    </FormModal>
  )
}
