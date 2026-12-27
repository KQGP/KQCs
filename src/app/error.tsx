'use client';
export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="grid min-h-screen place-items-center p-6 text-center">
      <div className="space-y-3"><h1 className="text-2xl font-bold">Something went wrong · حدث خطأ</h1>
        <button className="btn" onClick={reset}>Try again · أعد المحاولة</button></div>
    </main>
  );
}
