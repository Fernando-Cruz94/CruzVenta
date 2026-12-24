import { useMemo } from "react";
import { formatScaled, parseScaled, type Unit } from "@cruzventa/core";
import { useApp } from "./context.tsx";
import type { MessageKey } from "./i18n/index.ts";

/** Reads and writes quantities the way this business writes its numbers. */
export function useQuantity() {
  const { business, t } = useApp();
  const format = business.numberFormat;
  return useMemo(() => {
    const write = (quantity: number) => formatScaled(quantity, 3, format, { minDecimals: 0 });
    return {
      write,
      show: (quantity: number, unit: Unit) => t(`amount_${unit}` as MessageKey, { amount: write(quantity) }),
      /** Null when it is not a number. */
      read: (text: string) => parseScaled(text, 3, format),
      example: write(1500),
    };
  }, [format, t]);
}
