import Link from 'next/link';
export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center p-6 text-center">
      <div className="space-y-3"><h1 className="text-2xl font-bold">Page not found · الصفحة غير موجودة</h1>
        <Link className="btn" href="/">Home · الرئيسية</Link></div>
    </main>
  );
}
