let dragging = false

export function setVolumeDragging(value: boolean): void {
  dragging = value
}

export function isVolumeDragging(): boolean {
  return dragging
}
