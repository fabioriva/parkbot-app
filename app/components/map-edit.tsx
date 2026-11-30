"use client"

import {
  createContext,
  useCallback,
  useMemo,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react"
import { Button } from "~/components/ui/button"
import { Badge } from "~/components/ui/badge"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog"
import {
  Field,
  FieldError,
  FieldDescription,
  FieldLabel,
} from "~/components/ui/field"
import { Input } from "~/components/ui/input"
import { Spinner } from "~/components/ui/spinner"
import { isValidCard, MapEditError } from "~/lib/map-edit"
import { m } from "@paraglide/messages.js"

interface EditStallDialogOptions {
  definitions: {
    cards: number
    minCard?: number
    maxCard?: number
    stallStatus: {
      FREE: number
      LOCK: number
      PAPA?: number
      RSVD?: number
    }
  }
  stall: {
    nr: string | number
    status: number
  }
  onConfirm?: (status: number) => void | Promise<void>
}

interface EditStallDialogContextValue {
  showEditDialog: (options: EditStallDialogOptions) => void
  disabled: boolean
}

const EditStallDialogContext =
  createContext<EditStallDialogContextValue | null>(null)

export const useEditStallDialog = () => {
  const context = useContext(EditStallDialogContext)
  if (!context) {
    throw new Error("useEditDialog must be used within EditDialogProvider")
  }
  return context
}

export function EditStallDialogProvider({
  children,
  disabled = false,
}: {
  children: ReactNode
  disabled?: boolean
}) {
  const [dialog, setDialog] = useState<{
    options: EditStallDialogOptions
    version: number
  } | null>(null)
  const request = useRef(false)
  const disabledRef = useRef(disabled)
  disabledRef.current = disabled
  const showEditDialog = useCallback((options: EditStallDialogOptions) => {
    if (disabledRef.current || request.current) return
    setDialog((current) => ({ options, version: (current?.version ?? 0) + 1 }))
  }, [])
  const contextValue = useMemo(
    () => ({ showEditDialog, disabled }),
    [showEditDialog, disabled]
  )

  return (
    <EditStallDialogContext.Provider value={contextValue}>
      {children}
      {dialog && (
        <EditStallDialog
          key={dialog.version}
          options={dialog.options}
          disabled={disabled}
          request={request}
        />
      )}
    </EditStallDialogContext.Provider>
  )
}

// Drafts and request feedback belong to the dialog, not the map context.
function EditStallDialog({
  options,
  disabled,
  request,
}: {
  options: EditStallDialogOptions
  disabled: boolean
  request: RefObject<boolean>
}) {
  const [open, setOpen] = useState(true)
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const disabledRef = useRef(disabled)
  disabledRef.current = disabled
  const min = options.definitions.minCard ?? 1
  const max = options.definitions.maxCard ?? options.definitions.cards
  const reserved = Object.values(options.definitions.stallStatus).filter(
    (status): status is number => typeof status === "number"
  )
  const [pending, setPending] = useState<"card" | "free" | "lock" | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const initial = String(options.stall.status)
  const [value, setValue] = useState(
    isValidCard(initial, min, max, reserved) ? initial : ""
  )
  const valid = isValidCard(value, min, max, reserved)
  const status = options?.stall.status
  const statuses = options?.definitions.stallStatus
  const currentState =
    status === undefined || !statuses
      ? null
      : status === statuses.FREE
        ? {
            label: m.map_tooltip_free(),
            color:
              "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-300",
          }
        : status === statuses.LOCK
          ? {
              label: m.map_tooltip_locked(),
              color:
                "bg-purple-100 text-purple-900 dark:bg-purple-950 dark:text-purple-300",
            }
          : status === statuses.PAPA
            ? {
                label: m.map_edit_status_code({ status }),
                color:
                  "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-300",
              }
            : status === statuses.RSVD
              ? {
                  label: m.map_edit_status_code({ status }),
                  color:
                    "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
                }
              : isValidCard(String(status), min, max, reserved)
                ? {
                    label: m.map_tooltip_card({ status }),
                    color:
                      "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-300",
                  }
                : {
                    label: m.map_edit_status_code({ status }),
                    color: "bg-muted text-muted-foreground",
                  }
  const busy = pending !== null
  useEffect(() => {
    if (saveError) errorRef.current?.focus()
  }, [saveError])
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (request.current || disabledRef.current) return
    setValue(e.target.value)
    setError(!isValidCard(e.target.value, min, max, reserved))
    setSaveError(null)
  }
  const handleConfirm = async (action: "card" | "free" | "lock") => {
    if (disabledRef.current || request.current || !open || !options?.onConfirm)
      return
    if (action === "card" && !isValidCard(value, min, max, reserved)) {
      setError(true)
      inputRef.current?.focus()
      return
    }
    const status =
      action === "card"
        ? Number(value)
        : options.definitions.stallStatus[action === "free" ? "FREE" : "LOCK"]
    request.current = true
    setPending(action)
    setSaveError(null)
    try {
      await options.onConfirm(status)
      setOpen(false)
    } catch (error) {
      setSaveError(
        error instanceof MapEditError ? error.message : m.map_edit_save_error()
      )
    } finally {
      request.current = false
      setPending(null)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!request.current) setOpen(next)
      }}
    >
      {options && (
        <DialogContent className="sm:max-w-sm" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {m.map_edit_dialog_title({ nr: options.stall.nr })}
            </DialogTitle>
            <DialogDescription>
              {m.map_edit_dialog_description()}
            </DialogDescription>
            {currentState && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-muted-foreground">
                  {m.map_edit_current_status()}
                </span>
                <Badge
                  variant="secondary"
                  className={`${currentState.color} h-auto max-w-full py-1 whitespace-normal tabular-nums`}
                >
                  {currentState.label}
                </Badge>
              </div>
            )}
          </DialogHeader>
          <form
            className="space-y-4"
            noValidate
            aria-busy={busy}
            onSubmit={(event) => {
              event.preventDefault()
              void handleConfirm("card")
            }}
          >
            <div
              role="group"
              aria-label={m.map_edit_quick_actions()}
              className="grid grid-cols-2 gap-2 border-b pb-4"
            >
              <Button
                type="button"
                variant="outline"
                disabled={busy || disabled || !options.onConfirm}
                onClick={() => void handleConfirm("free")}
              >
                {pending === "free" && <Spinner aria-hidden="true" />}
                {pending === "free"
                  ? m.map_edit_saving()
                  : m.map_edit_dialog_button_clear()}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy || disabled || !options.onConfirm}
                onClick={() => void handleConfirm("lock")}
              >
                {pending === "lock" && <Spinner aria-hidden="true" />}
                {pending === "lock"
                  ? m.map_edit_saving()
                  : m.map_edit_dialog_button_lock()}
              </Button>
            </div>
            <Field data-invalid={error}>
              <FieldLabel htmlFor={id}>
                {m.map_edit_dialog_field_label()}
              </FieldLabel>
              <Input
                id={id}
                ref={inputRef}
                min={min}
                max={max}
                name="value"
                type="number"
                step={1}
                inputMode="numeric"
                value={value}
                onChange={handleChange}
                readOnly={busy || disabled}
                aria-invalid={error}
                aria-describedby={`${id}-description${error ? ` ${id}-error` : ""}`}
                autoFocus
              />
              {error && (
                <FieldError id={`${id}-error`}>
                  {m.map_edit_dialog_field_error({ min, max })}
                </FieldError>
              )}
              <FieldDescription id={`${id}-description`}>
                {m.map_edit_dialog_field_description({ min, max })}
              </FieldDescription>
            </Field>
            {saveError && (
              <FieldError ref={errorRef} tabIndex={-1}>
                {saveError}
              </FieldError>
            )}
            <DialogFooter className="sm:items-center">
              <DialogClose
                disabled={busy}
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    className="w-full sm:mr-auto sm:w-auto"
                    disabled={busy}
                  >
                    {m.cancel()}
                  </Button>
                }
              />
              <Button
                type="submit"
                className="w-full sm:w-auto"
                disabled={!valid || busy || disabled || !options.onConfirm}
              >
                {pending === "card" && <Spinner aria-hidden="true" />}
                {pending === "card"
                  ? m.map_edit_saving()
                  : m.map_edit_dialog_button_status()}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  )
}
