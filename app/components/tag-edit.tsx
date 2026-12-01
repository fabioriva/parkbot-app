import { useState, useEffect, useId } from "react"
import { Button } from "~/components/ui/button"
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
import { m } from "@paraglide/messages.js"

const PIN_PATTERN = /^[a-fA-F0-9]{3}$/

interface EditTagDialogProps {
  open: boolean
  onConfirm: (code: string) => void | Promise<void>
  onOpenChange: (open: boolean) => void
  tag: {
    code: string
    nr?: number
  }
}

export function EditTagDialog({
  open,
  onConfirm,
  onOpenChange,
  tag,
}: EditTagDialogProps) {
  const pinId = useId()
  const [error, setError] = useState(false)
  const [value, setValue] = useState(tag.code)
  const valid = PIN_PATTERN.test(value)
  useEffect(() => {
    if (open) {
      setValue(tag.code)
      setError(false)
    }
  }, [open, tag.nr, tag.code])
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(!PIN_PATTERN.test(e.target.value))
    setValue(e.target.value)
  }
  const handleConfirm = (event: React.MouseEvent<HTMLElement>) => {
    if (!valid) {
      event.preventDefault()
      setError(true)
      return
    }
    setError(false)
    onConfirm(value.toUpperCase())
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {m.tags_edit_dialog_title({ nr: tag.nr ?? "" })}
          </DialogTitle>
          <DialogDescription>
            {m.tags_edit_dialog_description({ nr: tag.nr ?? "" })}
          </DialogDescription>
        </DialogHeader>
        <Field data-invalid={error}>
          <FieldLabel htmlFor={pinId}>
            {m.tags_edit_dialog_field_label()}
          </FieldLabel>
          <Input
            id={pinId}
            className="h-10 font-mono text-base tracking-widest uppercase"
            type="text"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            minLength={3}
            maxLength={3}
            name="pin"
            value={value}
            onChange={handleChange}
            aria-invalid={error}
            aria-describedby={`${pinId}-description${error ? ` ${pinId}-error` : ""}`}
          />
          {error && (
            <FieldError id={`${pinId}-error`}>
              {m.tags_edit_dialog_field_error()}
            </FieldError>
          )}
          <FieldDescription id={`${pinId}-description`}>
            {m.tags_edit_dialog_field_description()}
          </FieldDescription>
        </Field>
        <DialogFooter className="sm:items-center">
          <DialogClose
            render={
              <Button
                variant="outline"
                onClick={() => {
                  setError(false)
                }}
              >
                {m.cancel()}
              </Button>
            }
          />
          <DialogClose
            render={
              <Button onClick={handleConfirm} disabled={!valid}>
                {m.confirm()}
              </Button>
            }
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
