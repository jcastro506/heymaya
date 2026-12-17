import { useId } from "react";

/**
 * Original layered illustration for the sample. Reusing one scene makes
 * the opening and the payoff line up, just as Maya suggests in the edit.
 */
export function CoffeeScene() {
  const id = useId().replaceAll(":", "");
  const paint = (name: string) => "url(#" + id + name + ")";
  return (
    <svg
      viewBox="0 0 360 486"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
      className="coffee-scene"
    >
      <defs>
        <linearGradient id={id + "light"} x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#ffe5b9" />
          <stop offset=".52" stopColor="#ffc775" />
          <stop offset="1" stopColor="#ec884e" />
        </linearGradient>
        <linearGradient id={id + "surface"} x1="0" x2="1" y1="0" y2=".65">
          <stop stopColor="#ffd5b7" />
          <stop offset=".45" stopColor="#ffaf86" />
          <stop offset="1" stopColor="#e3775e" />
        </linearGradient>
        <linearGradient id={id + "glass"} x1="0" x2="1" y1="0" y2=".08">
          <stop stopColor="#fff8d9" stopOpacity=".88" />
          <stop offset=".13" stopColor="#fff8dc" stopOpacity=".3" />
          <stop offset=".36" stopColor="#ffecdd" stopOpacity=".66" />
          <stop offset=".54" stopColor="#fff5ec" stopOpacity=".33" />
          <stop offset=".84" stopColor="#763848" stopOpacity=".4" />
          <stop offset="1" stopColor="#fff1cb" stopOpacity=".7" />
        </linearGradient>
        <linearGradient id={id + "brew"} x1=".04" x2=".93" y1="0" y2=".55">
          <stop stopColor="#351421" />
          <stop offset=".23" stopColor="#742714" />
          <stop offset=".48" stopColor="#b9511f" />
          <stop offset=".7" stopColor="#70231b" />
          <stop offset=".93" stopColor="#45141a" />
          <stop offset="1" stopColor="#652018" />
        </linearGradient>
        <linearGradient id={id + "cream"} x1=".29" x2=".8" y1=".02" y2=".8">
          <stop stopColor="#fff6da" />
          <stop offset=".35" stopColor="#fbd7a6" />
          <stop offset=".68" stopColor="#de8240" />
          <stop offset="1" stopColor="#aa4f25" />
        </linearGradient>
        <linearGradient id={id + "melt"} x1=".04" x2=".9" y1=".12" y2=".3">
          <stop stopColor="#ffc484" />
          <stop offset=".21" stopColor="#ffdb9e" />
          <stop offset=".61" stopColor="#d17b39" />
          <stop offset=".85" stopColor="#8b4925" />
          <stop offset="1" stopColor="#ed9a4c" />
        </linearGradient>
        <linearGradient id={id + "ice"} x1="0" x2=".85" y1=".31" y2=".92">
          <stop stopColor="#fffdf0" stopOpacity=".93" />
          <stop offset=".4" stopColor="#fff9e7" stopOpacity=".44" />
          <stop offset="1" stopColor="#fff7eb" stopOpacity=".08" />
        </linearGradient>
        <clipPath id={id + "inside"}>
          <path d="M59 159q119-33 234-4l-25 227c-3 25-167 36-175 6Z" />
        </clipPath>
        <g id={id + "cube"}>
          <path
            d="M6 8 41 0q8-1 11 7l8 31-8 12-38 8q-5 1-8-5L0 18Z"
            fill={paint("ice")}
            stroke="#fff4d9"
            strokeOpacity=".76"
            strokeWidth="2"
          />
          <path d="M2 15 46 6l7 33-38 9Z" fill="#ffeecc" opacity=".26" />
          <path d="M10 14 38 8M6 18l5 22m40 0-21 6" stroke="#fffbee" strokeWidth="3" strokeLinecap="round" />
          <path d="m2 15 8 37 6-3-2-2-7-25M58 36l-7 13-18 5-16-2 33-11" fill="#65243a" opacity=".18" />
          <path d="m20 23 9-3-3 4m11 5 5-2-5 6-4 2Z" fill="#fff3d8" />
        </g>
        <pattern id={id + "check"} width="36" height="36" patternUnits="userSpaceOnUse" patternTransform="rotate(-15)">
          <rect width="36" height="36" fill="#fff3cf" />
          <path d="M0 9H36M9 0V36" stroke="#e46248" opacity=".65" strokeWidth="18" />
        </pattern>
      </defs>
      <rect width="360" height="486" fill={paint("light")} />
      <path d="M-60 210 28-30h54L-6 204m100 3 92-237h138L168 230" fill="#ffefbf" opacity=".67" />
      <path d="M-12 201 360 162v338H0Z" fill={paint("surface")} />
      <path d="m-26 288 398-110m-300 337 320-99" stroke="#c95b3c" strokeWidth="2" opacity=".38" />
      <path d="M-50 200c37-27 104-14 165 3 38 10 93 4 130-2l118-39-370 39" fill="#ffe6ac" opacity=".88" />
      <path d="m-20 384 298-54 118 99v76H-20Z" fill="#963951" opacity=".24" />
      <path d="m-23 364 295-46 123 101v73H0Z" fill={paint("check")} />
      <path d="m-23 364 295-46 123 101" stroke="#fff3d1" strokeWidth="5" />
      <path
        d="M255 129c28-27 70-55 131-52M310 93c-3-41 12-90 63-107m-95 49c2 23 17 67 26 71"
        stroke="#544729"
        strokeWidth="4"
      />
      <path d="M302 95C272 82 246 41 253-7c29 12 61 39 49 102Z" fill="#558147" />
      <path d="M304 97c-1-45 49-99 97-97-4 35-47 69-97 97Z" fill="#2d6244" />
      <path d="M332 82c-23 18-31 39-26 87 29-10 55-53 52-87Z" fill="#497644" />
      <path d="M309 159c8-34 17-55 37-77m-45 8Q288 27 260 9" stroke="#c4bc56" strokeWidth="2" />
      <ellipse cx="245" cy="385" rx="157" ry="35" transform="rotate(-4 245 385)" fill="#812931" opacity=".35" />
      <ellipse cx="183" cy="396" rx="105" ry="30" fill="#71302e" opacity=".6" />
      <ellipse cx="181" cy="393" rx="96" ry="30" fill="#de977b" />
      <ellipse cx="181" cy="391" rx="89" ry="27" fill="#562225" />
      <path d="m53 143 33 247c4 36 184 39 190-4l24-246" fill={paint("glass")} stroke="#fffbe8" strokeWidth="4" />
      <ellipse cx="176" cy="143" rx="123" ry="34" fill="#fff3d1" opacity=".46" />
      <g clipPath={paint("inside")}>
        <path className="brew" d="M52 191 291 188v221H61Z" fill={paint("brew")} />
        <path className="melt" d="M52 190 291 188v221H61Z" fill={paint("melt")} />
        <g className="milk-waves">
          <path
            d="M66 182c17 44 58 32 47 63-10 32 39 31 31 73-4 23 21 66 10 102q20-90 34-60c5 20-8 50 13 64q33-42 15-94c42 6 27 27 44 55q1-55 30-90l18-106Z"
            fill={paint("cream")}
          />
          <path
            d="M273 199c5 25-51 34-39 58s26 18 20 42c-6 24-50 52-41 79q-3-31 19-49c27 38 17 45 37 58l31-196Z"
            fill="#763518"
            opacity=".78"
          />
          <path
            d="M181 196c46 12 27 53 2 68-40 24 11 39 23 64 7 16-15 35-36 49 81-31 60-81 26-85-18-3-20-7-9-16 24-19 57-54 18-81Z"
            fill="#a74f25"
          />
          <path
            d="M147 218c36 43-28 44-10 77 10 18 42 47 22 85 37-34 2-65-5-83-11-26 50-43 13-81Z"
            fill="#fff0bd"
            opacity=".8"
          />
          <path
            d="M232 224c9 61-34 29-23 58 29 8 24 43 23 60 10-28 9-35-3-56-13-22 36-29 3-62Z"
            fill="#fcd395"
            opacity=".8"
          />
          <path
            d="M95 243c-14 5-10 51 9 70 20 20 55 17 23 66 43-37 11-56-4-73-20-22-5-46-28-63Z"
            fill="#db8b43"
            opacity=".75"
          />
          <path d="M111 399c7-18 22-30 3-47s-12-44-12-44c-18 14-15 52-24 71Z" fill="#803818" />
          <path
            d="M198 311c-2-9-20-13-32-22m89-75c-1 30-54 58-19 68"
            stroke="#ffefcb"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
        <g className="clear-ice">
          <use href={"#" + id + "cube"} transform="translate(109 313) scale(1.2)" />
          <use href={"#" + id + "cube"} transform="translate(224 289) rotate(22) scale(1.45)" />
          <use href={"#" + id + "cube"} transform="translate(91 234) rotate(6) scale(1.1)" />
          <use href={"#" + id + "cube"} transform="translate(169 247) rotate(-15) scale(1.15)" />
          <use href={"#" + id + "cube"} transform="translate(186 319) rotate(-4) scale(1.25)" />
        </g>
      </g>
      <g className="brew">
        <ellipse cx="178" cy="184" rx="110" ry="32" fill="#9d502b" stroke="#64211d" strokeWidth="3" />
        <ellipse cx="179" cy="184" rx="102" ry="27" fill="#5a2013" />
        <path d="M88 185c7-16 39-21 61-22 57-8 115 1 128 20-24 16-61 28-104 26-60-4-67-15-85-24Z" fill="#a24818" />
        <path
          d="M134 162c-21 8-29 20-5 29 33 8 43-5 53 1 12 8-30 12-43 12 13 6 67 12 92-2 20-12-10-23-39-17-23 5-85-7-58-23Z"
          fill="#fbc58e"
        />
      </g>
      <g className="ice-top">
        <use href={"#" + id + "cube"} transform="translate(87 137) rotate(15) scale(1.1)" />
        <use href={"#" + id + "cube"} transform="translate(217 134) rotate(16) scale(1.05)" />
        <use href={"#" + id + "cube"} transform="translate(117 173) rotate(-8) scale(.8)" />
        <use href={"#" + id + "cube"} transform="translate(204 174) rotate(-12) scale(.85)" />
      </g>
      <g className="pour">
        <path
          d="M162-17c10 62 11 140 8 186-10 2-14 10-10 14 8 6 37 8 45-2 5-6-4-10-10-11-3-49-17-118-5-190Z"
          fill="#fffcde"
        />
        <path d="M184-18c-9 61 12 123 6 189l6 1c-1-54-13-125-1-190Z" fill="#f2c998" opacity=".77" />
        <path
          d="M180 162c-2-65-6-125-9-169m-8 182-10 3m39-16 8-10"
          stroke="white"
          strokeLinecap="round"
          strokeWidth="4"
        />
        <circle cx="154" cy="155" r="3" fill="white" />
        <circle cx="198" cy="144" r="2" fill="white" />
      </g>
      <ellipse cx="176" cy="143" rx="123" ry="34" stroke="#fffdee" strokeWidth="4" />
      <path d="M60 158q112 62 237-1l-23 233c-5 37-185 33-189 0Z" fill={paint("glass")} opacity=".15" />
      <path
        d="M70 161 99 383q5 16 43 18M91 172l24 205m176-216-22 216"
        stroke="#fffde9"
        strokeWidth="5"
        opacity=".66"
        strokeLinecap="round"
      />
      <path
        d="M153 179l7 99m3 19 5 82m95-210-16 188"
        stroke="#fff9e4"
        strokeWidth="3"
        opacity=".35"
        strokeLinecap="round"
      />
      <path
        d="M74 184 95 334m-4-93 6 42m174-43 5-55"
        stroke="white"
        strokeWidth="5"
        opacity=".8"
        strokeLinecap="round"
      />
      <path d="M90 395c22 23 145 25 171-1" stroke="#fff3e4" strokeWidth="4" />
      <g fill="#fffbe4" opacity=".85">
        <circle cx="228" cy="270" r="4.5" />
        <circle cx="212" cy="323" r="2" />
        <circle cx="239" cy="298" r="3" />
        <circle cx="131" cy="314" r="3" />
        <circle cx="118" cy="272" r="2" />
        <circle cx="242" cy="256" r="2" />
      </g>
    </svg>
  );
}
