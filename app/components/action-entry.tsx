import { useId, useState } from "react"
import { useLoaderData, useParams } from "react-router"
import { z } from "zod"
import { Button } from "~/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "~/components/ui/field"
import { Input } from "~/components/ui/input"
import { useConfirmDialog } from "~/components/confirm-dialog"
import { toast } from "~/components/ui/toast"
import { actionResponse } from "~/lib/action"
import { m } from "@paraglide/messages.js"

interface ActionEntryProps {
  disabled?: boolean
  action: {
    key: "action-entry"
    enable: { status: boolean | 0 | 1 }
    entry: number
    min: number
    max: number
  }
}

export function ActionEntry({ action, disabled = false }: ActionEntryProps) {
  const data = useLoaderData<{ token: string | null }>()
  const params = useParams()
  const { showConfirmDialog } = useConfirmDialog()
  const cardId = useId()
  const { enable, entry, min, max } = action
  const [card, setCard] = useState(String(min))
  const result = z.coerce.number().int().min(min).max(max).safeParse(card)
  const error = card.trim() === "" || !result.success

  const handleConfirm = () => {
    if (disabled || error || !result.success || !enable.status) return
    const cardNumber = result.data
    showConfirmDialog({
      title: m.entry_call_confirm_dialog_title(),
      description: m.entry_call_confirm_dialog_description({
        entry,
        card: cardNumber,
      }),
      onConfirm: async () => {
        try {
          const url = `${import.meta.env.VITE_BACKEND_URL}/${params.aps}/operation/entry`
          const res = await fetch(url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${data.token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ entry, card: cardNumber }),
          })
          await actionResponse(res)
        } catch {
          toast.add({
            type: "error",
            description: m.entry_call_error_network(),
          })
        }
      },
    })
  }

  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button
            className="w-full"
            disabled={disabled || !enable.status}
            onClick={() => setCard(String(min))}
          >
            {m.entry_call()}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{m.entry_call_dialog_title()}</DialogTitle>
          <DialogDescription>
            {m.entry_call_dialog_description({ entry })}
          </DialogDescription>
        </DialogHeader>
        <Field data-invalid={error}>
          <FieldLabel htmlFor={cardId}>
            {m.entry_call_dialog_field_label()}
          </FieldLabel>
          <Input
            id={cardId}
            min={min}
            max={max}
            step={1}
            name="card"
            type="number"
            inputMode="numeric"
            autoFocus
            className="h-10 font-mono text-base tabular-nums"
            value={card}
            aria-invalid={error}
            aria-describedby={`${cardId}-description${error ? ` ${cardId}-error` : ""}`}
            onChange={(event) => setCard(event.target.value)}
          />
          <FieldDescription id={`${cardId}-description`}>
            {m.entry_call_dialog_field_description({ min, max })}
          </FieldDescription>
          {error && (
            <FieldError id={`${cardId}-error`}>
              {m.entry_call_dialog_field_error()}
            </FieldError>
          )}
        </Field>
        <DialogFooter className="sm:items-center">
          <DialogClose
            render={<Button variant="outline">{m.cancel()}</Button>}
          />
          <DialogClose
            render={
              <Button
                onClick={handleConfirm}
                disabled={disabled || error || !enable.status}
              >
                {m.entry_call_continue()}
              </Button>
            }
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
