import { Trash } from "lucide-react"
import { useLoaderData, useParams } from "react-router"
import { Button } from "~/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "~/components/ui/item"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip"
import { useConfirmDialog } from "~/components/confirm-dialog"
import { toast } from "~/components/ui/toast"
import { actionResponse } from "~/lib/action"
import { cn } from "~/lib/utils"
import { m } from "@paraglide/messages.js"
import type { loader } from "~/routes/aps/dashboard"

interface QueueItem {
  id: number
  card: number
  stall: number
}

interface QueueProps {
  queue: QueueItem[]
  disabled?: boolean
}

export const Queue = ({ queue, disabled = false }: QueueProps) => {
  const data = useLoaderData<typeof loader>()
  const params = useParams()
  const { showConfirmDialog } = useConfirmDialog()

  const handleConfirm = (item: QueueItem) => {
    if (disabled) return
    showConfirmDialog({
      title: m.exit_queue_dialog_title(),
      description: m.exit_queue_dialog_description({ card: item.card }),
      onConfirm: async () => {
        try {
          const url = `${import.meta.env.VITE_BACKEND_URL}/${params.aps}/queue/delete`
          const res = await fetch(url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${data.token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ ...item, index: item.id }),
          })
          await actionResponse(res)
        } catch {
          toast.add({
            type: "error",
            description: m.exit_queue_error_network(),
          })
        }
      },
    })
  }

  return (
    <ItemGroup className="gap-0!" aria-label={m.exit_queue_card_title()}>
      {queue.map((item, index) => (
        <Item
          size="sm"
          role="listitem"
          className={cn(
            "flex-nowrap gap-3 rounded-none border-0 border-b border-border/60 px-2 py-2 last:border-b-0",
            index === 0 && "rounded-lg bg-muted/50"
          )}
          key={item.id}
        >
          <ItemContent className="min-w-0 gap-0.5">
            <ItemTitle>
              {index === 0
                ? m.exit_queue_item_next()
                : m.exit_queue_item_title({ position: index + 1 })}
            </ItemTitle>
            <ItemDescription className="line-clamp-none flex! flex-wrap gap-x-3 gap-y-0.5">
              <span className="whitespace-nowrap">
                {m.exit_queue_item_card_label()}{" "}
                <strong className="font-mono font-semibold text-foreground tabular-nums">
                  {item.card}
                </strong>
              </span>
              <span className="whitespace-nowrap">
                {m.exit_queue_item_stall_label()}{" "}
                <strong className="font-mono font-semibold text-foreground tabular-nums">
                  {item.stall}
                </strong>
              </span>
            </ItemDescription>
          </ItemContent>
          <ItemActions className="shrink-0">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="rounded-full hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
                    aria-label={m.exit_queue_delete_label({ card: item.card })}
                    disabled={disabled}
                    onClick={() => handleConfirm(item)}
                  >
                    <Trash aria-hidden="true" />
                  </Button>
                }
              />
              <TooltipContent>
                {m.exit_queue_delete_label({ card: item.card })}
              </TooltipContent>
            </Tooltip>
          </ItemActions>
        </Item>
      ))}
    </ItemGroup>
  )
}
