import Link from 'next/link';

export default function PassNotFound() {
  return (
    <main className="grid min-h-screen place-items-center p-6 text-center">
      <div className="space-y-3">
        <h1 className="text-2xl font-bold">Pass not available · القسيمة غير متاحة</h1>
        <Link className="btn" href="/cards">Back to my cards · العودة إلى قسائمي</Link>
      </div>
    </main>
  );
}
