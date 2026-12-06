import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui";
import { useToast } from "@/components/Toast";
import { useRealtimeQuery } from "@/lib/useRealtime";
import type { Order } from "@/types";

const SOUND_ENABLED_KEY = "cafe-order-sound-enabled";

async function playOrderSound() {
  const context = new AudioContext();
  const resumed = context.resume();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const now = context.currentTime;

  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(880, now);
  oscillator.frequency.setValueAtTime(660, now + 0.2);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.addEventListener("ended", () => { void context.close(); }, { once: true });
  oscillator.start(now);
  oscillator.stop(now + 0.45);
  await resumed;
}

export function OrderSoundControl({ restaurantId }: { restaurantId: string }) {
  const { data: orders, loading, error } = useRealtimeQuery<Order>({
    table: "orders",
    filterColumn: "restaurant_id",
    filterValue: restaurantId,
    orderBy: { column: "created_at", ascending: false },
  });
  const { notify } = useToast();
  const [enabled, setEnabled] = useState(() => localStorage.getItem(SOUND_ENABLED_KEY) === "true");
  const knownOrderIds = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (loading || error) return;
    const currentOrderIds = new Set(orders.map((order) => order.id));
    if (knownOrderIds.current === null) {
      knownOrderIds.current = currentOrderIds;
      return;
    }

    const hasNewOrder = orders.some((order) => !knownOrderIds.current?.has(order.id));
    knownOrderIds.current = currentOrderIds;
    if (enabled && hasNewOrder) {
      void playOrderSound().catch((soundError: unknown) => {
        notify(soundError instanceof Error ? soundError.message : "Could not play the new-order sound", "error");
      });
    }
  }, [orders, loading, error, enabled, notify]);

  async function toggleSound() {
    if (enabled) {
      localStorage.setItem(SOUND_ENABLED_KEY, "false");
      setEnabled(false);
      return;
    }

    try {
      await playOrderSound();
      localStorage.setItem(SOUND_ENABLED_KEY, "true");
      setEnabled(true);
    } catch (soundError: unknown) {
      notify(soundError instanceof Error ? soundError.message : "Could not enable order sound", "error");
    }
  }

  return (
    <Button
      type="button"
      variant={enabled ? "secondary" : "outline"}
      size="sm"
      aria-pressed={enabled}
      onClick={() => { void toggleSound(); }}
    >
      {enabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
      New-order sound {enabled ? "on" : "off"}
    </Button>
  );
}
