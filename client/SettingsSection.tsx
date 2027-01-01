/**
 * Native-slot settings page for dsh-plugin-preemptive-reply.
 *
 * The page edits only this plugin's volatile Config through the shared
 * ctx.configForms mirror, so changed values reach the Host immediately and
 * survive restarts in the profile patch. Model pickers come from DSH's own
 * live model catalog; no endpoint or API-key input exists here by design.
 */

import { useEffect, useState, type ReactNode } from 'react'
import {
  DEFAULT_CONFIG,
  type ModelCatalog,
  type RuntimeConfig,
} from './shared'
import { useConfigForm } from './useConfigForm'

interface SettingsProps {
  t: (key: string, params?: Record<string, unknown>) => string
  form: any
  loadCatalog: () => Promise<ModelCatalog>
}

const MODEL_SEPARATOR = '\u0000'

function pairValue(provider: string, model: string): string {
  return provider.length > 0 && model.length > 0 ? `${provider}${MODEL_SEPARATOR}${model}` : ''
}

function parsePair(value: string): [string, string] {
  if (value.length === 0) return ['', '']
  const index = value.indexOf(MODEL_SEPARATOR)
  if (index < 0) return ['', '']
  return [value.slice(0, index), value.slice(index + 1)]
}

function Toggle(props: {
  checked: boolean
  disabled: boolean
  label: string
  onChange: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      className="dshr-toggle"
      disabled={props.disabled}
      onClick={() => props.onChange(!props.checked)}
    >
      <span className="dshr-toggle__thumb" aria-hidden="true" />
    </button>
  )
}

function Row(props: { label: string; description: string; children: ReactNode; stack?: boolean }) {
  return (
    <div className={props.stack === true ? 'dshr-row dshr-row--stack' : 'dshr-row'}>
      <div className="dshr-row__text">
        <span className="dshr-row__label">{props.label}</span>
        <span className="dshr-row__desc">{props.description}</span>
      </div>
      {props.stack === true ? props.children : <div className="dshr-control">{props.children}</div>}
    </div>
  )
}

function NumberSetting(props: {
  label: string
  description: string
  value: number
  min: number
  max: number
  step: number
  unit: string
  disabled: boolean
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(props.value)
  useEffect(() => { setDraft(props.value) }, [props.value])
  const commit = (): void => {
    if (props.disabled) return
    if (draft === props.value) return
    props.onCommit(Math.min(props.max, Math.max(props.min, Math.round(draft))))
  }
  return (
    <Row label={props.label} description={props.description}>
      <input
        className="dshr-range"
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={draft}
        disabled={props.disabled}
        aria-label={props.label}
        onChange={(event) => { setDraft(Number(event.target.value)) }}
        onMouseUp={commit}
        onTouchEnd={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="dshr-value">{draft} {props.unit}</span>
    </Row>
  )
}

function TextSetting(props: {
  label: string
  description: string
  value: string
  placeholder?: string
  multiline?: boolean
  disabled: boolean
  applyLabel: string
  onCommit: (value: string) => void
}) {
  const [draft, setDraft] = useState(props.value)
  useEffect(() => { setDraft(props.value) }, [props.value])
  const dirty = draft !== props.value
  const commit = (): void => {
    if (props.disabled || !dirty) return
    props.onCommit(draft)
  }
  const common = {
    className: props.multiline === true ? 'dshr-textarea' : 'dshr-input',
    value: draft,
    disabled: props.disabled,
    'aria-label': props.label,
    onChange: (event: { target: { value: string } }) => { setDraft(event.target.value) },
    onBlur: commit,
  }
  return (
    <div className="dshr-row dshr-row--stack">
      <div className="dshr-row__text">
        <span className="dshr-row__label">{props.label}</span>
        <span className="dshr-row__desc">{props.description}</span>
      </div>
      <div className="dshr-field-stack">
        {props.multiline === true
          ? <textarea {...common} rows={4} placeholder={props.placeholder} />
          : (
            <input
              {...common}
              type="text"
              placeholder={props.placeholder}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                commit()
              }}
            />
          )}
        <div className="dshr-field-actions">
          <span className="dshr-muted">{dirty ? '●' : ''}</span>
          <button
            type="button"
            className="dshr-btn"
            disabled={props.disabled || !dirty}
            onMouseDown={(event) => { event.preventDefault() }}
            onClick={commit}
          >
            {props.applyLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

function ModelSelect(props: {
  label: string
  value: string
  catalog: ModelCatalog | null
  loading: boolean
  disabled: boolean
  followLabel: string
  missingLabel: (model: string) => string
  onChange: (next: string) => void
}) {
  const [provider, model] = parsePair(props.value)
  const groups = props.catalog?.groups ?? []
  const known = provider.length === 0 || groups.some((group) =>
    group.id === provider && group.models.some((entry) => entry.id === model))
  const current = provider.length > 0 && model.length > 0 ? `${provider}/${model}` : ''

  return (
    <select
      className="dshr-select"
      aria-label={props.label}
      disabled={props.disabled}
      value={props.value}
      onChange={(event) => { props.onChange(event.target.value) }}
    >
      <option value="">{props.followLabel}</option>
      {groups.map((group) => (
        <optgroup key={group.id} label={group.name}>
          {group.models.map((entry) => (
            <option key={`${group.id}:${entry.id}`} value={pairValue(group.id, entry.id)}>
              {entry.name === entry.id ? entry.id : `${entry.name} (${entry.id})`}
            </option>
          ))}
        </optgroup>
      ))}
      {!known && current.length > 0 && (
        <option value={props.value}>
          {props.loading ? current : props.missingLabel(current)}
        </option>
      )}
    </select>
  )
}

export function SettingsSection(props: SettingsProps) {
  const { t, form, loadCatalog } = props
  const snapshot = useConfigForm(form)
  const stored = snapshot?.value as Partial<RuntimeConfig> | undefined
  const cfg: RuntimeConfig = { ...DEFAULT_CONFIG, ...(stored ?? {}) }
  const writable = Boolean(snapshot?.writable) && snapshot?.status === 'ready'

  const [busyField, setBusyField] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null)
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [catalogFailed, setCatalogFailed] = useState(false)

  const refreshCatalog = async (): Promise<void> => {
    setCatalogLoading(true)
    setCatalogFailed(false)
    try {
      setCatalog(await loadCatalog())
    } catch {
      setCatalogFailed(true)
    } finally {
      setCatalogLoading(false)
    }
  }

  useEffect(() => {
    void refreshCatalog()
    // refreshCatalog is intentionally created per render; the mount-time catalog is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const write = async (field: string, value: unknown): Promise<void> => {
    if (!writable) return
    setBusyField(field)
    setError(null)
    try {
      const ok = await form.set(field, value)
      if (!ok) setError(t('saveFailed'))
    } catch {
      setError(t('saveFailed'))
    } finally {
      setBusyField((current) => current === field ? null : current)
    }
  }

  const writeModel = async (role: 'router' | 'output', value: string): Promise<void> => {
    if (!writable) return
    const [provider, model] = parsePair(value)
    setBusyField(`${role}Model`)
    setError(null)
    try {
      const ok = await form.mutate([
        { op: 'set', path: [`${role}Provider`], value: provider },
        { op: 'set', path: [`${role}Model`], value: model },
      ])
      if (!ok) setError(t('saveFailed'))
    } catch {
      setError(t('saveFailed'))
    } finally {
      setBusyField((current) => current === `${role}Model` ? null : current)
    }
  }

  const disabled = !writable

  return (
    <div className="dshr-settings">
      <div className="dshr-hero">
        <h2 className="dshr-hero__title">{t('title')}</h2>
        <p className="dshr-hero__intro">{t('intro')}</p>
      </div>

      {snapshot?.status === 'unavailable' && (
        <div className="dshr-notice dshr-notice--hint">{t('unavailable')}</div>
      )}
      {snapshot?.status === 'ready' && !writable && (
        <div className="dshr-notice dshr-notice--hint">{t('readOnly')}</div>
      )}
      {error !== null && (
        <div className="dshr-notice dshr-notice--error" role="alert">{error}</div>
      )}
      {snapshot?.status === 'loading' && (
        <div className="dshr-card"><div className="dshr-card__body"><div className="dshr-banner">{t('loading')}</div></div></div>
      )}

      <section className="dshr-card">
        <div className="dshr-card__head">
          <h3 className="dshr-card__title">{t('sectionCore')}</h3>
        </div>
        <div className="dshr-card__body">
          <Row label={t('fieldEnabledLabel')} description={t('fieldEnabledDesc')}>
            <Toggle
              checked={cfg.enabled}
              disabled={disabled || busyField !== null}
              label={t('fieldEnabledLabel')}
              onChange={(next) => { void write('enabled', next) }}
            />
          </Row>
          <Row label={t('fieldReverseLabel')} description={t('fieldReverseDesc')}>
            <Toggle
              checked={cfg.reverseTiming}
              disabled={disabled || busyField !== null}
              label={t('fieldReverseLabel')}
              onChange={(next) => { void write('reverseTiming', next) }}
            />
          </Row>
          <NumberSetting
            label={t('fieldRevealDelayLabel')}
            description={t('fieldRevealDelayDesc')}
            value={cfg.revealDelayMs}
            min={300}
            max={10000}
            step={100}
            unit={t('unitMs')}
            disabled={disabled || busyField !== null}
            onCommit={(value) => { void write('revealDelayMs', value) }}
          />
          <NumberSetting
            label={t('fieldDebounceLabel')}
            description={t('fieldDebounceDesc')}
            value={cfg.debounceMs}
            min={80}
            max={2000}
            step={20}
            unit={t('unitMs')}
            disabled={disabled || busyField !== null}
            onCommit={(value) => { void write('debounceMs', value) }}
          />
        </div>
      </section>

      <section className="dshr-card">
        <div className="dshr-card__head">
          <h3 className="dshr-card__title">{t('sectionModels')}</h3>
          <button
            type="button"
            className="dshr-btn dshr-btn--ghost"
            disabled={catalogLoading}
            onClick={() => { void refreshCatalog() }}
          >
            {catalogLoading ? t('modelsLoading') : t('modelsRefresh')}
          </button>
        </div>
        <div className="dshr-card__body">
          <div className="dshr-banner dshr-banner--privacy" style={{ margin: '12px 0 0' }}>{t('modelsExisting')}</div>
          {catalogFailed && <div className="dshr-notice dshr-notice--error" style={{ marginTop: 10 }}>{t('modelsLoadFailed')}</div>}
          {!catalogLoading && !catalogFailed && (catalog?.groups.length ?? 0) === 0 && (
            <div className="dshr-notice dshr-notice--hint" style={{ marginTop: 10 }}>{t('modelsEmpty')}</div>
          )}
          <Row label={t('fieldRouterLabel')} description={t('fieldRouterDesc')}>
            <ModelSelect
              label={t('fieldRouterLabel')}
              value={pairValue(cfg.routerProvider, cfg.routerModel)}
              catalog={catalog}
              loading={catalogLoading}
              disabled={disabled || busyField !== null}
              followLabel={t('modelsFollowDefault')}
              missingLabel={(model) => t('modelsCurrentMissing', { model })}
              onChange={(next) => { void writeModel('router', next) }}
            />
          </Row>
          <Row label={t('fieldOutputLabel')} description={t('fieldOutputDesc')}>
            <ModelSelect
              label={t('fieldOutputLabel')}
              value={pairValue(cfg.outputProvider, cfg.outputModel)}
              catalog={catalog}
              loading={catalogLoading}
              disabled={disabled || busyField !== null}
              followLabel={t('modelsFollowDefault')}
              missingLabel={(model) => t('modelsCurrentMissing', { model })}
              onChange={(next) => { void writeModel('output', next) }}
            />
          </Row>
          <TextSetting
            label={t('fieldPromptLabel')}
            description={t('fieldPromptDesc')}
            value={cfg.fastSystemPrompt}
            placeholder={t('promptPlaceholder')}
            multiline
            disabled={disabled || busyField !== null}
            applyLabel={t('apply')}
            onCommit={(value) => { void write('fastSystemPrompt', value) }}
          />
          <Row label={t('fieldHideThinkingLabel')} description={t('fieldHideThinkingDesc')}>
            <Toggle
              checked={cfg.hideThinking}
              disabled={disabled || busyField !== null}
              label={t('fieldHideThinkingLabel')}
              onChange={(next) => { void write('hideThinking', next) }}
            />
          </Row>
        </div>
      </section>
    </div>
  )
}
