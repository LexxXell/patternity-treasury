import { useState } from 'react'
import type { ProjectView } from '../../../shared/types'
import { Badge, Field, FormModal, Money, Notice } from '../components'
import { call, useTreasury } from '../lib'

export function Projects (props: { onOpen: (id: string) => void }) {
  const view = useTreasury()
  const [creating, setCreating] = useState(false)
  const [archived, setArchived] = useState(false)
  const projects = view.projects.filter(project => archived || !project.archived)

  return (
    <>
      <div className='row spread'>
        <label className='check'><input type='checkbox' checked={archived} onChange={event => setArchived(event.target.checked)} />Show archived</label>
        <button className='primary' disabled={!view.recovery.complete} onClick={() => setCreating(true)}>New project</button>
      </div>
      {projects.length === 0 && <Notice tone='info'>No projects yet. A project keeps its addresses and coins apart from the others.</Notice>}
      <div className='tiles'>
        {projects.map(project => (
          <button key={project.id} className='card tile' onClick={() => props.onOpen(project.id)}>
            <span className='row spread'><strong>{project.name}</strong><span className='row'>{project.archived && <Badge>Archived</Badge>}{project.conflict ? <Badge tone='bad'>Conflict</Badge> : project.dirty && <Badge tone='warn'>Not synced</Badge>}</span></span>
            <span className='muted clamp'>{project.description}</span>
            <Money value={project.totals.balance} className='large' />
            <span className='muted'>{[`${project.addressCount} address(es)`, ...(project.dpns?.names ?? []).map(name => `${name}.dash`)].join(' · ')}</span>
          </button>
        ))}
      </div>
      {creating && <ProjectModal onClose={() => setCreating(false)} />}
    </>
  )
}

export function ProjectModal (props: { project?: ProjectView, onClose: () => void }) {
  const { project } = props
  const [name, setName] = useState(project?.name ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [website, setWebsite] = useState(project?.website ?? '')
  const submit = async (): Promise<void> => {
    if (project != null) {
      await call('project.update', { id: project.id, name, description, website, archived: project.archived })
    } else {
      await call('project.create', { name, description, website })
    }
  }

  return (
    <FormModal title={project != null ? 'Edit project' : 'New project'} submit='Save' onClose={props.onClose} onSubmit={submit}>
      <Field label='Name'><input value={name} maxLength={100} autoFocus onChange={event => setName(event.target.value)} /></Field>
      <Field label='Website'><input value={website} placeholder='https://' maxLength={500} onChange={event => setWebsite(event.target.value)} /></Field>
      <Field label='Description'><textarea rows={3} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
    </FormModal>
  )
}
