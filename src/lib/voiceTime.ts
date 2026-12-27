/**
 * 음성으로 말한 시각을 영업 시간대(저녁 6시 ~ 다음 날 새벽)에 맞게 읽는다.
 * 오전/오후나 24시간제로 말한 시각은 그대로 따르고, "10시 40분"처럼 어느 쪽인지
 * 알 수 없는 시각만 추정한다.
 */

/** 하루 영업은 저녁 6시에 시작한다. 그보다 이른 시각은 다음 날 새벽으로 저장된다. */
const BUSINESS_DAY_START_HOUR = 18;
const DAY_MINUTES = 24 * 60;

/** 이보다 긴 근무로 종료하려 하면 저장 전에 되묻는다. */
export const VOICE_LONG_WORK_MINUTES = 8 * 60;
/** 시계 차이나 반올림해서 말하는 정도는 아직 안 된 시각으로 보지 않는다. */
export const VOICE_FUTURE_TOLERANCE_MINUTES = 30;
/** 아침에 말한 시각을 아침으로 볼 수 있는 범위. 이보다 오래된 시각은 전날 저녁으로 읽는다. */
const MORNING_LOOKBACK_MINUTES = 3 * 60;

export interface VoiceClock {
  /** 지금 시각 "HH:mm" */
  now: string;
  /** 보고 있는 날짜가 오늘 영업일인지. 지난 날짜면 지금 시각과 비교하지 않는다. */
  isCurrentBusinessDay: boolean;
}

export interface SpokenTime {
  time: string;
  /** 오전/오후를 말하지 않았을 때 12시간 차이 나는 다른 해석 */
  alternate?: string;
}

export function toClockString(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** 영업일 기준 분. 저장할 때와 똑같이 18시 이전은 다음 날로 센다. */
export function businessMinutes(time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return (hour < BUSINESS_DAY_START_HOUR ? DAY_MINUTES : 0) + hour * 60 + minute;
}

export function resolveSpokenTime(input: {
  meridiem?: string;
  hour: number;
  minute: number;
  /** "02:40", "22시"처럼 24시간제로 말했는지 */
  is24Hour?: boolean;
  clock?: VoiceClock;
}): SpokenTime | null {
  const { meridiem, minute, clock } = input;
  let hour = input.hour;
  if (hour === 24) hour = 0;
  if (hour > 23 || minute > 59) return null;
  if (input.is24Hour || hour === 0 || hour > 12) return { time: toClockString(hour, minute) };

  const am = hour % 12;
  const pm = am + 12;
  const fixed = fixedHour(meridiem, hour, am, pm);
  if (fixed !== null) return { time: toClockString(fixed, minute) };

  const morning = toClockString(am, minute);
  const evening = toClockString(pm, minute);
  const nightFirst = am < 6 ? morning : evening;
  const other = nightFirst === morning ? evening : morning;
  if (nightFirst === evening && clock?.isCurrentBusinessDay) {
    const elapsed = businessMinutes(clock.now) - businessMinutes(morning);
    if (elapsed >= -VOICE_FUTURE_TOLERANCE_MINUTES && elapsed <= MORNING_LOOKBACK_MINUTES) {
      return { time: morning, alternate: evening };
    }
  }
  return { time: nightFirst, alternate: other };
}

function fixedHour(
  meridiem: string | undefined,
  hour: number,
  am: number,
  pm: number,
): number | null {
  switch (meridiem) {
    case "오전":
    case "새벽":
      return am;
    case "아침":
      return hour === 12 ? 12 : am;
    case "오후":
      return pm;
    case "낮":
    case "점심":
      return am >= 1 && am <= 5 ? pm : hour;
    case "저녁":
    case "밤":
      return am >= 5 ? pm : am;
    default:
      return null;
  }
}

/** 귀로 들어도 헷갈리지 않게 밤/새벽을 붙여 읽는다. */
export function formatSpokenTime(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  const period =
    hour === 0
      ? "밤"
      : hour < 6
        ? "새벽"
        : hour < 12
          ? "아침"
          : hour === 12
            ? "낮"
            : hour < 18
              ? "오후"
              : hour < 21
                ? "저녁"
                : "밤";
  const spokenHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${period} ${spokenHour}시${minute ? ` ${minute}분` : ""}`;
}

export function formatWorkLength(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}분`;
  return rest ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

export type FinishTimeCheck =
  | { status: "ok"; time?: string }
  /** 시작보다 이르거나 같은 시각. 저장하지 않는다. */
  | { status: "before-start"; time: string; startTime: string }
  | { status: "too-long"; time?: string; startTime: string; minutes: number }
  | { status: "future"; time: string };

/**
 * 종료 시각을 시작 시각과 맞춰 본다.
 * 오전/오후를 말하지 않은 시각이 시작보다 이르면 다른 해석이 맞는지 한 번 더 본다.
 */
export function checkFinishTime(
  spoken: SpokenTime | undefined,
  startTimes: string[],
  clock: VoiceClock | undefined,
): FinishTimeCheck {
  const endTime = spoken?.time ?? clock?.now;
  if (!endTime || startTimes.length === 0) return { status: "ok", time: spoken?.time };
  const starts = [...startTimes].sort((a, b) => businessMinutes(a) - businessMinutes(b));
  const first = businessMinutes(starts[0]);
  const last = businessMinutes(starts[starts.length - 1]);
  const latest = clock?.isCurrentBusinessDay
    ? businessMinutes(clock.now) + VOICE_FUTURE_TOLERANCE_MINUTES
    : Infinity;

  let time = endTime;
  if (businessMinutes(time) <= last) {
    const alternate = spoken?.alternate;
    if (
      !alternate ||
      businessMinutes(alternate) <= last ||
      businessMinutes(alternate) > latest
    ) {
      return { status: "before-start", time, startTime: starts[starts.length - 1] };
    }
    time = alternate;
  }

  const saved = spoken ? time : undefined;
  const minutes = businessMinutes(time) - first;
  if (minutes >= VOICE_LONG_WORK_MINUTES) {
    return { status: "too-long", time: saved, startTime: starts[0], minutes };
  }
  if (spoken && businessMinutes(time) > latest) return { status: "future", time };
  return { status: "ok", time: saved };
}
