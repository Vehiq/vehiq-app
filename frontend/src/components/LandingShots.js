import { useTranslation } from "react-i18next";
import { ArrowRight } from "lucide-react";
import { DemoButton } from "@/components/DemoButton";

// Paczka 24B: app screenshots under the hero — sharago.pl shows pl-*, sharago.com shows en-* (language by domain).
const SHOTS = {
  pl: [
    { src: "/landing/pl-garaz.webp", w: 750, h: 1299, caption: "Przypomnienia o terminach w jednym miejscu",
      alt: "Ekran garażu Sharago z powiadomieniami o terminach OC i wymiany oleju dla Audi RS4 i Austina 7 Ruby" },
    { src: "/landing/pl-terminy.webp", w: 750, h: 1425, caption: "OC, przegląd i serwis każdego auta",
      alt: "Zakładka Przegląd Audi RS4 z terminami: ubezpieczenie OC, wymiana oleju i przegląd techniczny" },
  ],
  en: [
    { src: "/landing/en-historia.webp", w: 750, h: 1434, caption: "Full service history, year by year",
      alt: "Service history of a 1935 Austin 7 Ruby in Sharago, entries grouped by year with costs" },
    { src: "/landing/en-auto.webp", w: 750, h: 1302, caption: "Every car with its own profile",
      alt: "Audi RS4 overview in Sharago with sell, share and print QR buttons and its due dates" },
  ],
};

export const siteLang = (uiLang) => {
  const host = typeof window !== "undefined" ? window.location.hostname : "";
  if (host.endsWith("sharago.com")) return "en";
  if (host.endsWith("sharago.pl")) return "pl";
  return (uiLang || "pl").startsWith("en") ? "en" : "pl"; // preview / localhost: UI language
};

export default function LandingShots() {
  const { t, i18n } = useTranslation();
  const lang = siteLang(i18n.language);
  return (
    <section className="max-w-5xl mx-auto px-0 sm:px-6 pt-4 pb-16" data-testid="landing-shots" data-lang={lang}>
      <h2 className="text-2xl sm:text-3xl font-semibold text-center mb-8 px-6" data-testid="landing-shots-title">
        {lang === "en" ? "This is your garage" : "Tak wygląda Twój garaż"}
      </h2>
      <div className="flex sm:justify-center gap-5 sm:gap-10 overflow-x-auto snap-x snap-mandatory px-6 pb-2 [scrollbar-width:none]" data-testid="landing-shots-scroller">
        {SHOTS[lang].map((s, i) => (
          <figure key={s.src} className="snap-center shrink-0 w-[78vw] max-w-[290px] sm:w-[290px]" data-testid={`landing-shot-${i}`}>
            <div className="rounded-[2rem] bg-[#0A0E16] border border-[#2B7FE8]/25 p-2 shadow-[0_20px_60px_-25px_rgba(43,127,232,0.45)]">
              <img src={s.src} width={s.w} height={s.h} alt={s.alt} loading="lazy" decoding="async"
                className="block w-full h-auto rounded-[1.5rem]" style={{ aspectRatio: `${s.w} / ${s.h}` }} />
            </div>
            <figcaption className="text-xs sm:text-sm text-vehiq-muted text-center mt-3 whitespace-nowrap overflow-hidden text-ellipsis" data-testid={`landing-shot-caption-${i}`}>{s.caption}</figcaption>
          </figure>
        ))}
      </div>
      <div className="flex justify-center mt-8 px-6">
        <DemoButton label={lang === "en" ? "Try the demo" : "Zobacz demo"} testId="landing-shots-demo"
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-md bg-[#2B7FE8] hover:bg-[#1F6FD8] text-white font-medium transition-colors disabled:opacity-70">
          <ArrowRight size={16} />
        </DemoButton>
      </div>
    </section>
  );
}
