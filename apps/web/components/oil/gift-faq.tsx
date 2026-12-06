'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { FAQ_ITEMS } from '@/lib/content'
import { cn } from '@/lib/utils'
import { Eyebrow, MaskLines, MediaFrame, Ph } from './primitives'

export function GiftSection() {
  return (
    <section className="bg-champagne text-ink py-24 md:py-36">
      <div className="mx-auto grid max-w-[1400px] items-center gap-14 px-5 md:px-10 lg:grid-cols-12 lg:gap-16">
        <div className="lg:order-2 lg:col-span-6">
          <MediaFrame
            src="/images/gift-set.webp"
            alt="A green gift box holding three small glass oil bottles"
            caption="[PHOTO / ELEGANT BOXED OIL SET]"
            clip
            parallax={6}
            className="aspect-[4/3] w-full"
            sizes="(min-width: 1024px) 50vw, 100vw"
          />
        </div>
        <div className="lg:order-1 lg:col-span-6">
          <Eyebrow tone="dark">08 / Something worth sharing</Eyebrow>
          <h2 className="mt-8 text-[clamp(2.75rem,6vw,5.5rem)] leading-[1]">
            <MaskLines
              lines={[
                'Good things,',
                <em key="g" className="text-bronze">
                  beautifully given.
                </em>,
              ]}
            />
          </h2>
          <div data-stagger="0.12" className="mt-10 max-w-md">
            <h3 className="font-serif text-3xl font-medium italic">
              A place at every celebration.
            </h3>
            <p className="text-ink/80 mt-6 text-[15px] leading-relaxed">
              <Ph>[FESTIVAL GIFT SET NAME] · [CONTENTS] · [SIZES]</Ph>
            </p>
            <p className="mt-4 font-serif text-3xl font-medium">
              From <span className="ph">[PRICE]</span>
            </p>
            <p className="text-ink/60 mt-4 text-sm">
              Gift collection preview. Packaging, prices and availability to be confirmed.
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}

export function FaqSection() {
  const [open, setOpen] = useState<number | null>(0)

  return (
    <section id="faq" className="bg-ivory py-24 md:py-36">
      <div className="mx-auto grid max-w-[1400px] gap-14 px-5 md:px-10 lg:grid-cols-12 lg:gap-16">
        <div className="lg:col-span-5">
          <Eyebrow>09 / A few honest answers</Eyebrow>
          <h2 className="text-forest mt-8 text-[clamp(2.75rem,5.4vw,5rem)] leading-[1]">
            <MaskLines lines={['Before it reaches', <em key="k">your kitchen.</em>]} />
          </h2>
          <div data-reveal className="border-forest/25 mt-12 border p-6">
            <p className="text-forest text-xs font-semibold tracking-[0.28em] uppercase">
              Our promise
            </p>
            <p className="text-ink/85 mt-3 text-[15px] leading-relaxed">
              Easy return or replacement if the oil is not as described.{' '}
              <span className="ph">[CONFIRM TERMS BEFORE LAUNCH]</span>
            </p>
          </div>
        </div>

        <div data-stagger="0.08" className="lg:col-span-7">
          {FAQ_ITEMS.map((item, i) => {
            const isOpen = open === i
            return (
              <div key={item.q} className="border-forest/20 border-t last:border-b">
                <h3>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`faq-panel-${i}`}
                    id={`faq-trigger-${i}`}
                    onClick={() => setOpen(isOpen ? null : i)}
                    className="flex min-h-16 w-full items-center justify-between gap-6 py-6 text-left"
                  >
                    <span className="text-forest font-serif text-2xl font-medium md:text-3xl">
                      <Ph>{item.q}</Ph>
                    </span>
                    <Plus
                      aria-hidden
                      className={cn(
                        'text-forest size-6 shrink-0 transition-transform duration-500',
                        isOpen && 'rotate-45',
                      )}
                    />
                  </button>
                </h3>
                <div
                  id={`faq-panel-${i}`}
                  role="region"
                  aria-labelledby={`faq-trigger-${i}`}
                  className={cn(
                    'grid transition-[grid-template-rows] duration-500 ease-out',
                    isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
                  )}
                >
                  <div className="overflow-hidden">
                    <p className="text-sage max-w-xl pb-7 text-[15px] leading-relaxed">
                      <Ph>{item.a}</Ph>
                    </p>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
