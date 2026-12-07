export function LegalNote({ updated }: { updated: string }) {
  return <p className="small muted">Редакція від {updated}.</p>;
}
