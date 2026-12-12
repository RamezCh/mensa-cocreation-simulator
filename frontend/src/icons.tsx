import type { SVGProps } from "react";

/** Small line icons (24-unit grid, 1.6 stroke). Kept here so the app needs no icon dependency. */
const PATHS: Record<string, JSX.Element> = {
  select: <path d="M5 3l13 7.5-5.6 1.4L10 18z" />,
  hand: <path d="M8 13V5.5a1.5 1.5 0 013 0V11m0-1V4.5a1.5 1.5 0 013 0V11m0-5.5a1.5 1.5 0 013 0V13a7 7 0 01-7 7h-.5a6 6 0 01-4.7-2.3L3.6 15a1.5 1.5 0 012.3-1.9L8 15" />,
  rect: <rect x="4" y="6" width="16" height="12" rx="1" />,
  ellipse: <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />,
  polygon: <><path d="M5 18l2-11 8-3 4 8-6 7z" /><circle cx="5" cy="18" r="1.3" /><circle cx="7" cy="7" r="1.3" /><circle cx="15" cy="4" r="1.3" /><circle cx="19" cy="12" r="1.3" /><circle cx="13" cy="19" r="1.3" /></>,
  wallline: <><path d="M4 18V8h9v-3h7" strokeWidth="3" /><circle cx="4" cy="18" r="1.4" fill="currentColor" /><circle cx="20" cy="5" r="1.4" fill="currentColor" /></>,
  walls: <><path d="M4 5h16v14H4z" strokeWidth="2.4" /><circle cx="4" cy="5" r="1.6" fill="currentColor" /><circle cx="20" cy="19" r="1.6" fill="currentColor" /></>,
  undo: <path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11" />,
  redo: <path d="M15 14l5-5-5-5m5 5H9.5a5.5 5.5 0 000 11H13" />,
  play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />,
  pause: <><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronLeft: <path d="M15 6l-6 6 6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" /></>,
  rotate: <path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7" />,
  download: <path d="M12 4v11m-5-5l5 5 5-5M5 20h14" />,
  upload: <path d="M12 20V9m-5 5l5-5 5 5M5 4h14" />,
  more: <><circle cx="5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="19" cy="12" r="1.3" fill="currentColor" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  alert: <><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17.2v.1" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8v.1" /></>,
  fit: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  grid: <path d="M4 4h16v16H4zM4 12h16M12 4v16" />,
  layers: <path d="M12 4l8.5 4.5L12 13 3.5 8.5zM3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" />,
  sliders: <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4" />,
  arrowLeft: <path d="M19 12H5m6-6l-6 6 6 6" />,
  arrowRight: <path d="M5 12h14m-6-6l6 6-6 6" />,
  save: <path d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6" />,
  file: <path d="M6 3h8l4 4v14H6zM14 3v4h4" />,
  door: <><path d="M5 20h14M7 20V4h10v16" /><circle cx="14.5" cy="12" r=".9" fill="currentColor" /></>,
  stairs: <path d="M4 20h4v-4h4v-4h4V8h4V4" />,
  people: <><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0111 0M16 5.2a3 3 0 010 5.6M20.5 19a5.5 5.5 0 00-3-4.9" /></>,
  seat: <path d="M7 4v9h10M7 13v7M17 13v7M7 9h8a2 2 0 012 2v2" />,
  volume: <path d="M4 10v4h4l5 4V6L8 10zM16.5 9a4 4 0 010 6M19 6.5a7.5 7.5 0 010 11" />,
  leaf: <path d="M5 19c0-9 6-14 15-14 0 9-5 15-14 15M5 19l7-7" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  exit: <path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10" />,
  layout: <path d="M4 4h16v16H4zM4 10h16M10 10v10" />,
  pencil: <path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3" />,
  bulb: <path d="M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0012 3z" />,
  food: <path d="M7 3v8m-2-8v5a2 2 0 004 0V3M7 11v10M16 21V3c-2.2 0-4 2.5-4 6s1.5 4 4 4" />,
  coffee: <path d="M5 9h11v5a5 5 0 01-5 5h-1a5 5 0 01-5-5zM16 10h1.5a2.5 2.5 0 010 5H16M8 3v3M11 3v3M14 3v3" />,
  calendar: <path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5" />,
  music: <><path d="M9 18V5l11-2v13" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></>,
  presentation: <path d="M3 4h18M5 4v10h14V4M12 14v3M8 21l4-4 4 4" />,
  paddle: <><path d="M14.5 3.5a5.5 5.5 0 017.8 7.8l-5 5-7.8-7.8z" /><path d="M9.5 8.5l-6 6 2 2 1.5-1.5 2 2 6-6" /><circle cx="5" cy="5" r="1.6" /></>,
  book: <path d="M4 5a2 2 0 012-2h5v17H6a2 2 0 00-2 2zM20 5a2 2 0 00-2-2h-5v17h5a2 2 0 012 2z" />,
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false" className="ic" {...rest}>
      {PATHS[name]}
    </svg>
  );
}
