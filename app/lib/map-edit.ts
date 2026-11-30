import { m } from "@paraglide/messages.js"

export class MapEditError extends Error {}

export function isValidCard(
  value: string,
  min: number,
  max: number,
  reserved: number[]
) {
  const number = Number(value)
  return (
    /^\d+$/.test(value) &&
    Number.isSafeInteger(number) &&
    number >= min &&
    number <= max &&
    !reserved.includes(number)
  )
}

// The API can reject a command using HTTP 200 and a warning/error severity.
export async function checkMapEditResponse(response: Response) {
  if (response.status === 401 || response.status === 403)
    throw new MapEditError(m.map_edit_save_denied())
  if (!response.ok) throw new MapEditError(m.map_edit_save_error())
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null)
  if (
    body &&
    typeof body === "object" &&
    "severity" in body &&
    body.severity === "success"
  )
    return
  const message =
    body && typeof body === "object" && "message" in body
      ? body.message
      : undefined
  if (message === "Card in use")
    throw new MapEditError(m.map_edit_card_in_use())
  if (message === "Card not valid" || message === "Parameters not valid")
    throw new MapEditError(m.map_edit_card_rejected())
  if (message === "Stall not valid")
    throw new MapEditError(m.map_edit_stall_rejected())
  throw new MapEditError(m.map_edit_save_error())
}
