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
import { Item, ItemActions, ItemContent, ItemTitle } from "~/components/ui/item"
import { useConfirmDialog } from "~/components/confirm-dialog"
import { toast } from "~/components/ui/toast"
import { actionResponse } from "~/lib/action"
import { ppTooltipT, safeMessageT } from "~/lib/trans"
import { m } from "@paraglide/messages.js"

interface ActionPPButton {
  key: string
  value: string | number
  tooltip: string
}

interface ActionPPProps {
  action: {
    key: string
    enable: { status: boolean | 0 | 1 }
    device: number
    min: number
    max: number
    buttons: ActionPPButton[]
  }
  disabled?: boolean
}

export function ActionPP({ action, disabled = false }: ActionPPProps) {
  const data = useLoaderData<{ token: string | null }>()
  const params = useParams()
  const { showConfirmDialog } = useConfirmDialog()

  const destinationId = useId()
  const [open, setOpen] = useState(false)
  const [destination, setDestination] = useState("")
  const result = z.coerce
    .number()
    .int()
    .min(action.min)
    .max(action.max)
    .safeParse(destination)
  const valid = destination.trim() !== "" && result.success
  const error = destination !== "" && !valid
  const unavailable = disabled || !action.enable.status
  const fixedButtons = action.buttons.filter(
    (item) => item.key === "A" || item.key === "B"
  )
  const destinationButtons = action.buttons.filter((item) =>
    ["D", "E", "F"].includes(item.key)
  )

  const handleConfirm = (item: ActionPPButton) => {
    if (unavailable) return
    let value: string | number
    if (item.key === "A" || item.key === "B") value = item.value
    else {
      if (!valid || !result.success || !["D", "E", "F"].includes(item.key))
        return
      value = result.data
    }
    showConfirmDialog({
      title: m.action_pp_confirm_dialog_title(),
      description: m.action_pp_confirm_dialog_description({
        key: item.key,
        value,
      }),
      onConfirm: async () => {
        setOpen(false)
        try {
          const url = `${import.meta.env.VITE_BACKEND_URL}/${params.aps}/operation/pp`
          const res = await fetch(url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${data.token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              device: action.device,
              key: item.key,
              value,
            }),
          })
          await actionResponse(res)
        } catch {
          toast.add({ type: "error", description: m.action_pp_error_network() })
        }
      },
    })
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setDestination("")
        setOpen(next)
      }}
    >
      <DialogTrigger
        render={
          <Button disabled={unavailable}>
            {safeMessageT("action", action.key)}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{m.action_pp_dialog_title()}</DialogTitle>
          <DialogDescription>
            {m.action_pp_dialog_description()}
          </DialogDescription>
        </DialogHeader>
        {fixedButtons.length > 0 && (
          <div className="flex flex-col gap-3">
            {fixedButtons.map((item, key) => (
              <Item
                variant="outline"
                size="xs"
                className="flex-col items-stretch gap-2 sm:flex-row sm:items-center"
                key={key}
              >
                <ItemContent className="min-w-0">
                  <ItemTitle className="line-clamp-none [overflow-wrap:anywhere]">
                    {ppTooltipT(item.tooltip)}
                  </ItemTitle>
                </ItemContent>
                <ItemActions className="w-full sm:w-auto">
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full font-mono tabular-nums sm:w-auto"
                    disabled={unavailable}
                    onClick={() => handleConfirm(item)}
                  >
                    {item.value} + {item.key}
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </div>
        )}
        {destinationButtons.length > 0 && (
          <>
            <Field data-invalid={error}>
              <FieldLabel htmlFor={destinationId}>
                {m.action_pp_destination_label()}
              </FieldLabel>
              <Input
                id={destinationId}
                min={action.min}
                max={action.max}
                step={1}
                type="number"
                inputMode="numeric"
                autoFocus
                className="h-10 font-mono text-base tabular-nums"
                value={destination}
                readOnly={unavailable}
                onChange={(event) => setDestination(event.target.value)}
                aria-invalid={error}
                aria-describedby={`${destinationId}-description${error ? ` ${destinationId}-error` : ""}`}
              />
              <FieldDescription id={`${destinationId}-description`}>
                {m.action_pp_destination_description({
                  min: action.min,
                  max: action.max,
                })}
              </FieldDescription>
              {error && (
                <FieldError id={`${destinationId}-error`}>
                  {m.action_pp_destination_error({
                    min: action.min,
                    max: action.max,
                  })}
                </FieldError>
              )}
            </Field>
            <div className="flex flex-col gap-3">
              {destinationButtons.map((item, key) => (
                <Item
                  variant="outline"
                  size="xs"
                  className="flex-col items-stretch gap-2 sm:flex-row sm:items-center"
                  key={key}
                >
                  <ItemContent className="min-w-0">
                    <ItemTitle className="line-clamp-none [overflow-wrap:anywhere]">
                      {ppTooltipT(item.tooltip)}
                    </ItemTitle>
                  </ItemContent>
                  <ItemActions className="w-full sm:w-auto">
                    <Button
                      size="sm"
                      className="w-full font-mono tabular-nums sm:w-auto"
                      disabled={unavailable || !valid}
                      onClick={() => handleConfirm(item)}
                    >
                      {valid && result.success
                        ? result.data
                        : m.action_pp_destination_label()}{" "}
                      + {item.key}
                    </Button>
                  </ItemActions>
                </Item>
              ))}
            </div>
          </>
        )}
        <DialogFooter>
          <DialogClose
            render={<Button variant="outline">{m.close()}</Button>}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
