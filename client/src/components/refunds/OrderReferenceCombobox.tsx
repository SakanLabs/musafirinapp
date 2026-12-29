import * as React from "react"
import { Search, X, Check, ChevronsUpDown, FileText, Loader2 } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn, formatCurrency } from "@/lib/utils"
import type { RefundReferenceOption } from "@/lib/queries/refunds"

interface OrderReferenceComboboxProps {
  options: RefundReferenceOption[]
  selectedValue: string
  onSelect: (option: RefundReferenceOption | null) => void
  isLoading?: boolean
  disabled?: boolean
  placeholder?: string
  className?: string
}

export function OrderReferenceCombobox({
  options,
  selectedValue,
  onSelect,
  isLoading = false,
  disabled = false,
  placeholder = "Pilih & cari No. Order / Invoice...",
  className,
}: OrderReferenceComboboxProps) {
  const [open, setOpen] = React.useState(false)
  const [searchQuery, setSearchQuery] = React.useState("")
  const [highlightedIndex, setHighlightedIndex] = React.useState(0)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)

  const selectedOption = React.useMemo(() => {
    if (!selectedValue) return undefined
    return options.find(
      (opt) => opt.referenceNumber === selectedValue || opt.invoiceNumber === selectedValue
    )
  }, [options, selectedValue])

  const filteredOptions = React.useMemo(() => {
    const trimmed = searchQuery.trim()
    if (!trimmed) return options
    const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean)
    return options.filter((opt) => {
      const target = [
        opt.referenceNumber,
        opt.invoiceNumber,
        opt.label,
        opt.agentName,
        opt.guestName,
        opt.vendorName,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
      return tokens.every((t) => target.includes(t))
    })
  }, [options, searchQuery])

  React.useEffect(() => {
    if (open) {
      setSearchQuery("")
      setHighlightedIndex(0)
      setTimeout(() => {
        inputRef.current?.focus()
      }, 50)
    }
  }, [open])

  React.useEffect(() => {
    setHighlightedIndex(0)
  }, [searchQuery])

  React.useEffect(() => {
    if (!open || !listRef.current) return
    const el = listRef.current.children[highlightedIndex] as HTMLElement | undefined
    if (el) {
      el.scrollIntoView({ block: "nearest" })
    }
  }, [highlightedIndex, open])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setHighlightedIndex((prev) =>
        filteredOptions.length > 0 ? (prev + 1) % filteredOptions.length : 0
      )
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setHighlightedIndex((prev) =>
        filteredOptions.length > 0
          ? (prev - 1 + filteredOptions.length) % filteredOptions.length
          : 0
      )
    } else if (e.key === "Enter") {
      e.preventDefault()
      if (filteredOptions.length > 0 && filteredOptions[highlightedIndex]) {
        onSelect(filteredOptions[highlightedIndex])
        setOpen(false)
      }
    } else if (e.key === "Escape") {
      setOpen(false)
    }
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onSelect(null)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            "w-full min-w-0 overflow-hidden h-9 px-3 border border-[#e5e7eb] rounded-md bg-white text-xs font-medium flex items-center justify-between transition-colors outline-none",
            "hover:border-gray-400 focus:border-[#111111] focus:ring-1 focus:ring-[#111111]",
            "disabled:opacity-50 disabled:cursor-not-allowed text-left",
            className
          )}
          aria-expanded={open}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
            <FileText className="h-3.5 w-3.5 text-gray-400 shrink-0" />
            {selectedOption ? (
              <div className="flex items-center gap-1.5 truncate">
                <span className="font-mono font-bold text-gray-900 truncate">
                  {selectedOption.referenceNumber}
                </span>
                {selectedOption.guestName && (
                  <span className="text-gray-400 font-normal text-[11px] truncate">
                    · {selectedOption.guestName}
                  </span>
                )}
              </div>
            ) : selectedValue ? (
              <span className="font-mono font-semibold text-gray-900 truncate">
                {selectedValue}
              </span>
            ) : (
              <span className="text-gray-400 font-normal truncate">
                {isLoading ? "Memuat daftar order..." : placeholder}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 text-gray-400">
            {(selectedOption || selectedValue) && !disabled && (
              <span
                role="button"
                tabIndex={0}
                aria-label="Hapus pilihan order"
                className="p-1 hover:text-gray-700 hover:bg-gray-100 rounded transition-colors"
                onClick={handleClear}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    onSelect(null)
                  }
                }}
              >
                <X className="h-3.5 w-3.5" />
              </span>
            )}
            {isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" />
            ) : (
              <ChevronsUpDown className="h-3.5 w-3.5 opacity-60" />
            )}
          </div>
        </button>
      </PopoverTrigger>

      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-[340px] p-0 shadow-lg border-[#e5e7eb] rounded-lg overflow-hidden z-[60]"
        align="start"
        sideOffset={4}
      >
        {/* Search Input */}
        <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 bg-gray-50/70">
          <Search className="h-3.5 w-3.5 text-gray-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Cari No. Order / Invoice, agen, atau tamu..."
            className="w-full bg-transparent text-xs text-gray-900 placeholder:text-gray-400 outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="text-gray-400 hover:text-gray-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Options List */}
        <div ref={listRef} className="max-h-64 overflow-y-auto divide-y divide-gray-100">
          {isLoading ? (
            <div className="py-6 text-center text-xs text-gray-400 flex items-center justify-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Memuat daftar order...</span>
            </div>
          ) : filteredOptions.length === 0 ? (
            <div className="py-6 px-4 text-center text-xs text-gray-400">
              {searchQuery
                ? `Tidak ada order/invoice yang cocok dengan "${searchQuery}"`
                : "Belum ada data order untuk jenis layanan ini"}
            </div>
          ) : (
            filteredOptions.map((opt, idx) => {
              const isSelected =
                selectedValue === opt.referenceNumber ||
                (opt.invoiceNumber && selectedValue === opt.invoiceNumber)
              const isHighlighted = idx === highlightedIndex
              const showAgent =
                opt.agentName &&
                opt.guestName &&
                opt.agentName.toLowerCase() !== opt.guestName.toLowerCase()

              return (
                <button
                  key={`${opt.id}-${opt.referenceNumber}`}
                  type="button"
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => {
                    onSelect(opt)
                    setOpen(false)
                  }}
                  className={cn(
                    "w-full px-3 py-2 text-left transition-colors flex items-start justify-between gap-2",
                    isHighlighted ? "bg-zinc-100" : "bg-white hover:bg-zinc-50",
                    isSelected ? "bg-zinc-50" : ""
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-xs font-bold text-zinc-900">
                        {opt.referenceNumber}
                      </span>
                      {opt.invoiceNumber && opt.invoiceNumber !== opt.referenceNumber && (
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200">
                          {opt.invoiceNumber}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-600 truncate mt-0.5">
                      {showAgent ? (
                        <>
                          <span className="font-semibold text-blue-700">{opt.agentName}</span>
                          <span className="text-zinc-400"> · </span>
                          <span>{opt.guestName}</span>
                        </>
                      ) : (
                        <span>{opt.guestName || opt.agentName || "-"}</span>
                      )}
                    </div>
                    <div className="text-[10px] text-zinc-400 truncate">{opt.label}</div>
                  </div>
                  <div className="text-right shrink-0 flex flex-col items-end gap-1">
                    <span className="font-mono text-[11px] font-semibold text-zinc-800">
                      {formatCurrency(opt.totalAmount, opt.currency)}
                    </span>
                    {isSelected && <Check className="h-3.5 w-3.5 text-emerald-600" />}
                  </div>
                </button>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
