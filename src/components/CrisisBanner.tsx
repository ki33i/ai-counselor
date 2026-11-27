import { CRISIS_RESOURCES } from "@/lib/counseling/crisis";

export function CrisisBanner() {
  return (
    <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
      <p className="font-semibold">지금 많이 힘드시다면, 혼자 견디지 않으셔도 괜찮아요.</p>
      <p className="mt-1">아래 전화는 24시간 언제든 무료로 연결됩니다.</p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {CRISIS_RESOURCES.map((r) => (
          <li key={r.name} className="rounded-xl bg-white/70 px-3 py-2">
            <a
              href={`tel:${r.phone.split(" ")[0]}`}
              className="font-semibold underline-offset-2 hover:underline"
            >
              {r.name} {r.phone}
            </a>
            <span className="block text-xs text-rose-700">{r.description}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
