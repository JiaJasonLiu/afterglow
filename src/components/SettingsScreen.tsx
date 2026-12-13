import { useRef, useState } from 'react';
import { Download, EyeOff, LogOut, Trash2, Upload } from 'lucide-react';
import { useStore } from '../hooks/useStore.ts';
import { clearAll, exportJson, importJson, undismiss } from '../engine/store.ts';
import { StatsPanel } from './StatsPanel.tsx';

export function SettingsScreen() {
  const { items, dismissed } = useStore();
  const [showHidden, setShowHidden] = useState(false);
  const [message, setMessage] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const doExport = () => {
    const blob = new Blob([exportJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `afterglow-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const doImport = async (file: File) => {
    try {
      const count = await importJson(await file.text());
      setMessage(`Imported ${count} titles.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Import failed.');
    }
  };

  return (
    <div className="px-4 pb-28">
      <header className="pt-6 pb-4">
        <p className="font-mono text-[11px] tracking-[0.25em] text-dim uppercase">Afterglow</p>
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
      </header>

      <StatsPanel />

      <div className="rounded-2xl border border-line bg-panel p-4">
        <p className="font-semibold">Account</p>
        <p className="mt-1 text-sm text-dim">Signed in on this device. Search uses the server's TMDB key.</p>
        <a
          href="/logout"
          className="mt-3 inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-semibold"
        >
          <LogOut size={16} /> Sign out
        </a>
      </div>

      <div className="mt-3 rounded-2xl border border-line bg-panel p-4">
        <p className="font-semibold">Your data</p>
        <p className="mt-1 text-sm text-dim">
          {Object.keys(items).length} titles, synced across every device you sign in on. Export a JSON
          copy as a backup.
        </p>
        <div className="mt-3 flex gap-2">
          <button onClick={doExport} className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-line py-2.5 text-sm font-semibold">
            <Download size={16} /> Export
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-line py-2.5 text-sm font-semibold"
          >
            <Upload size={16} /> Import
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void doImport(f);
              e.target.value = '';
            }}
          />
        </div>
        {message && <p className="mt-2 text-sm text-ember">{message}</p>}
      </div>

      <div className="mt-3 rounded-2xl border border-line bg-panel p-4">
        <p className="font-semibold">Not interested</p>
        <p className="mt-1 text-sm text-dim">
          {dismissed.length === 0
            ? 'Titles you hide in Explore show up here, so you can bring them back.'
            : `${dismissed.length} ${dismissed.length === 1 ? 'title' : 'titles'} hidden from Explore.`}
        </p>
        {dismissed.length > 0 && (
          <button
            onClick={() => setShowHidden((v) => !v)}
            className="mt-3 flex items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-semibold"
          >
            <EyeOff size={16} /> {showHidden ? 'Hide list' : 'Show list'}
          </button>
        )}
        {showHidden && (
          <ul className="mt-3 flex flex-col divide-y divide-line">
            {[...dismissed].sort((a, b) => b.at - a.at).map((d) => (
              <li key={d.id} className="flex items-center gap-3 py-2">
                <p className="min-w-0 flex-1 truncate text-sm">{d.title}</p>
                <button onClick={() => undismiss(d.id)} className="text-sm font-semibold text-ember">
                  Bring back
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-3 rounded-2xl border border-line bg-panel p-4">
        <p className="font-semibold text-rose">Danger zone</p>
        <button
          onClick={() => {
            if (confirm('Delete every title, check-in, and note on ALL your devices? This cannot be undone.')) void clearAll();
          }}
          className="mt-3 flex items-center gap-2 rounded-xl border border-rose/40 px-4 py-2.5 text-sm font-semibold text-rose"
        >
          <Trash2 size={16} /> Clear all data
        </button>
      </div>

      <p className="mt-6 text-center font-mono text-[11px] text-dim">
        Afterglow · synced to your own private server
      </p>
    </div>
  );
}
