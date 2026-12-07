import { type ComponentProps } from "solid-js"

export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x="1.5" y="1.5" width="21" height="21" rx="5.5" fill="#071a10" stroke="#22c55e" stroke-width="1.5" />
      <path
        d="M7.5 16.5V7.5L16.5 16.5V7.5"
        stroke="#4ade80"
        stroke-width="2.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path d="M18.5 5.2L19.1 6.7L20.6 7.3L19.1 7.9L18.5 9.4L17.9 7.9L16.4 7.3L17.9 6.7L18.5 5.2Z" fill="#bbf7d0" />
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 96 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="nexus-splash-bg" x1="0" y1="0" x2="96" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#0a2214" />
          <stop offset="100%" stop-color="#030e08" />
        </linearGradient>
        <linearGradient id="nexus-splash-green" x1="20" y1="16" x2="76" y2="80" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#86efac" />
          <stop offset="50%" stop-color="#22c55e" />
          <stop offset="100%" stop-color="#15803d" />
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="84" height="84" rx="22" fill="url(#nexus-splash-bg)" stroke="url(#nexus-splash-green)" stroke-width="2.5" />
      <path
        d="M31 67V29L65 67V29"
        stroke="url(#nexus-splash-green)"
        stroke-width="10"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path d="M74 20L76.2 25.8L82 28L76.2 30.2L74 36L71.8 30.2L66 28L71.8 25.8L74 20Z" fill="#bbf7d0" />
    </svg>
  )
}

export const Logo = (props: { class?: string }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 180 42"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <defs>
        <linearGradient id="nexus-wordmark-green" x1="0" y1="4" x2="180" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#86efac" />
          <stop offset="55%" stop-color="#22c55e" />
          <stop offset="100%" stop-color="#16a34a" />
        </linearGradient>
      </defs>
      <rect x="2" y="5" width="32" height="32" rx="8" fill="#071a10" stroke="url(#nexus-wordmark-green)" stroke-width="1.8" />
      <path
        d="M11.5 28V14L24.5 28V14"
        stroke="url(#nexus-wordmark-green)"
        stroke-width="3.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path d="M27.5 10.2L28.3 12.2L30.3 13L28.3 13.8L27.5 15.8L26.7 13.8L24.7 13L26.7 12.2L27.5 10.2Z" fill="#bbf7d0" />
      <text
        x="45"
        y="29"
        fill="url(#nexus-wordmark-green)"
        font-family="Inter, system-ui, -apple-system, sans-serif"
        font-size="23"
        font-weight="800"
        letter-spacing="0.06em"
      >
        NEXUS
      </text>
    </svg>
  )
}
