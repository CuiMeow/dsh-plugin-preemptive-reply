/** Scoped CSS for the settings page; all colors come from DSH theme tokens. */
export const STYLES = `
.dshr-settings {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  max-width: 780px;
  padding: 2px 0 28px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.5;
}
.dshr-hero {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dshr-hero__title {
  margin: 0;
  font-size: 19px;
  line-height: 1.35;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.dshr-hero__intro {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
}
.dshr-card {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
  overflow: hidden;
}
.dshr-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
}
.dshr-card__title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dshr-card__body {
  display: flex;
  flex-direction: column;
  padding: 0 16px;
}
.dshr-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  padding: 13px 0;
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.dshr-row:first-child {
  border-top: 0;
}
.dshr-row--stack {
  flex-direction: column;
  gap: 9px;
}
.dshr-row__text {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.dshr-row__label {
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
}
.dshr-row__desc {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.55;
}
.dshr-control {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-height: 26px;
}
.dshr-value {
  min-width: 44px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.dshr-toggle {
  position: relative;
  width: 40px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l2));
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  cursor: pointer;
  flex: none;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.dshr-toggle[aria-checked="true"] {
  background: var(--dsw-alias-brand-primary);
  border-color: var(--dsw-alias-brand-primary);
}
.dshr-toggle__thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--dsw-alias-bg-layer-1, #fff);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  transition: transform 120ms ease;
}
.dshr-toggle[aria-checked="true"] .dshr-toggle__thumb {
  transform: translateX(16px);
}
.dshr-toggle:disabled {
  opacity: 0.5;
  cursor: default;
}

.dshr-select,
.dshr-input,
.dshr-textarea {
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12.5px;
  outline: none;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
.dshr-select {
  min-width: 260px;
  max-width: 340px;
  padding: 6px 28px 6px 10px;
}
.dshr-input {
  width: 100%;
  min-width: 220px;
  padding: 7px 10px;
}
.dshr-textarea {
  width: 100%;
  min-height: 104px;
  padding: 9px 10px;
  resize: vertical;
  line-height: 1.6;
}
.dshr-select:focus-visible,
.dshr-input:focus-visible,
.dshr-textarea:focus-visible,
.dshr-btn:focus-visible,
.dshr-toggle:focus-visible,
.dshr-range:focus-visible {
  border-color: var(--dsw-alias-brand-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, transparent);
  outline: none;
}
.dshr-input:disabled,
.dshr-textarea:disabled,
.dshr-select:disabled {
  opacity: 0.6;
  cursor: default;
}
.dshr-range {
  width: 210px;
  accent-color: var(--dsw-alias-brand-primary);
  cursor: pointer;
}
.dshr-field-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}
.dshr-field-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: flex-end;
}
.dshr-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 28px;
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
  white-space: nowrap;
}
.dshr-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2));
}
.dshr-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.dshr-btn--primary {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base, #fff);
}
.dshr-btn--ghost {
  border-color: transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
}
.dshr-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.dshr-inline--start {
  justify-content: flex-start;
}

.dshr-banner {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
}
.dshr-banner--privacy {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-layer-1));
}
.dshr-banner__title {
  margin: 0 0 3px;
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  font-weight: 600;
}
.dshr-banner__body {
  margin: 0;
}
.dshr-notice {
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.55;
}
.dshr-notice--error {
  color: var(--dsw-alias-state-error-primary, #d84a4a);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d84a4a) 9%, transparent);
}
.dshr-notice--hint {
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-2);
}
.dshr-muted {
  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  font-size: 11.5px;
}
.dshr-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 680px) {
  .dshr-row {
    flex-direction: column;
    gap: 8px;
  }
  .dshr-control,
  .dshr-inline {
    justify-content: flex-start;
  }
  .dshr-select {
    min-width: 0;
    width: 100%;
    max-width: none;
  }
  .dshr-control {
    width: 100%;
  }
  .dshr-range {
    width: min(240px, 62vw);
  }
}
`
