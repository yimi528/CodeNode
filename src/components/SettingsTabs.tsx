/** A compact, single-choice switch inside a settings page. */
export default function SettingsTabs<T extends string>({ label, items, value, onChange }: {
  label: string; items: readonly T[]; value: T; onChange: (item: T) => void;
}) {
  return <div className="settings-tabs" aria-label={label} role="group"
    onKeyDown={event => {
      const index = items.indexOf(value);
      const next = event.key === 'ArrowRight' ? (index + 1) % items.length
        : event.key === 'ArrowLeft' ? (index + items.length - 1) % items.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1;
      if (next < 0) return;
      event.preventDefault();
      event.currentTarget.querySelectorAll('button')[next]?.focus();
      onChange(items[next]);
    }}>
    {items.map(item => <button type="button" key={item} aria-pressed={value === item}
      tabIndex={value === item ? 0 : -1} onClick={() => onChange(item)}>{item}</button>)}
  </div>;
}
