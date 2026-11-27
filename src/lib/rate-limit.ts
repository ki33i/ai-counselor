/**
 * 요청 레이트 리밋 (남용 방지).
 *
 * 단일 인스턴스 메모리 기반의 고정 윈도우 방식입니다. 프로세스가 재시작되면 초기화되고,
 * 여러 인스턴스로 확장되면 인스턴스마다 따로 계산됩니다. 실제 배포(서버리스/다중 인스턴스)
 * 에서는 Upstash Redis 같은 공유 저장소 기반으로 교체해야 합니다.
 */

export interface RateLimitResult {
  ok: boolean;
  /** 남은 요청 수 */
  remaining: number;
  /** 윈도우가 끝날 때까지 남은 시간(초). 거부된 경우 UI에 안내할 값입니다. */
  retryAfter: number;
}

interface Bucket {
  count: number;
  /** 윈도우 만료 시각 (epoch ms) */
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/** 메모리 누수 방지: 오래된 버킷을 주기적으로 정리합니다. */
function sweep(now: number) {
  if (buckets.size < 1000) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

/**
 * @param key 요청 주체를 구분하는 키 (예: `chat:${ip}`)
 * @param limit 윈도우 내 허용 횟수
 * @param windowMs 윈도우 길이(ms)
 */
export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  sweep(now);

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, remaining: limit - 1, retryAfter: 0 };
  }

  const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  if (bucket.count >= limit) {
    return { ok: false, remaining: 0, retryAfter };
  }

  bucket.count += 1;
  return { ok: true, remaining: limit - bucket.count, retryAfter };
}

/** 프록시 환경을 고려한 클라이언트 IP 추출. 실패하면 "unknown"으로 묶입니다. */
export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}
