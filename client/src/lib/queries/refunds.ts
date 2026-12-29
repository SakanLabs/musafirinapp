import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api';

export type RefundDirection = 'to_customer' | 'from_vendor';
export type RefundServiceType =
  | 'hotel'
  | 'transportation'
  | 'service_order'
  | 'muthowif'
  | 'custom_la'
  | 'manual_invoice'
  | 'other';
export type RefundMethod = 'deposit' | 'bank_transfer' | 'cash' | 'vendor_credit';
export type RefundStatus = 'requested' | 'approved' | 'completed' | 'rejected';
export type VendorRefundStatus = 'not_applicable' | 'pending' | 'received';

export interface RefundRecord {
  id: number;
  number: string;
  direction: RefundDirection;
  serviceType: RefundServiceType;
  referenceId?: number | null;
  referenceNumber?: string | null;
  clientId?: number | null;
  clientName?: string | null;
  clientEmail?: string | null;
  clientPhone?: string | null;
  agentName?: string | null;
  guestName: string;
  vendorName?: string | null;
  refundType: 'full' | 'partial';
  reason: string;
  originalPaidAmount: string;
  deductionAmount: string;
  refundAmount: string;
  currency: string;
  exchangeRate?: string | null;
  idrAmount?: string | null;
  method: RefundMethod;
  bankName?: string | null;
  bankAccountNumber?: string | null;
  bankAccountName?: string | null;
  transferReference?: string | null;
  status: RefundStatus;
  vendorRefundStatus: VendorRefundStatus;
  vendorRefundAmount?: string | null;
  requestedBy?: string | null;
  processedBy?: string | null;
  refundedAt?: string | null;
  notes?: string | null;
  meta?: {
    depositCredited?: boolean;
    depositCreditedAt?: string;
    vendorDepositCredited?: boolean;
    vendorDepositCreditedAt?: string;
    vendorDepositId?: number;
    invoiceAdjusted?: boolean;
    adjustedInvoiceNumber?: string;
    history?: Array<{
      status: string;
      by?: string;
      at: string;
      notes?: string;
    }>;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRefundPayload {
  direction: RefundDirection;
  serviceType: RefundServiceType;
  referenceId?: number;
  referenceNumber?: string;
  clientId?: number | null;
  agentName?: string;
  guestName: string;
  vendorName?: string;
  refundType: 'full' | 'partial';
  reason: string;
  originalPaidAmount: number;
  deductionAmount: number;
  refundAmount: number;
  currency: string;
  exchangeRate?: number;
  idrAmount?: number;
  method: RefundMethod;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  transferReference?: string;
  vendorRefundStatus?: VendorRefundStatus;
  vendorRefundAmount?: number;
  notes?: string;
}

export interface UpdateRefundPayload {
  id: number;
  status?: RefundStatus;
  vendorRefundStatus?: VendorRefundStatus;
  vendorRefundAmount?: number;
  method?: RefundMethod;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  transferReference?: string;
  exchangeRate?: number;
  idrAmount?: number;
  notes?: string;
  actionNotes?: string;
}

export interface RefundReferenceOption {
  id: number;
  referenceNumber: string;
  invoiceNumber?: string | null;
  label: string;
  clientId?: number | null;
  agentName?: string | null;
  guestName?: string | null;
  vendorName?: string | null;
  totalAmount: number;
  paidAmount: number;
  currency: string;
  exchangeRate?: number | null;
  createdAt?: string | null;
}

export interface VendorDepositTransaction {
  id: number;
  vendorDepositId: number;
  type: 'refund_credit' | 'topup' | 'usage' | 'adjustment' | string;
  amount: string;
  balanceBefore: string;
  balanceAfter: string;
  currency: string;
  referenceNumber?: string | null;
  description?: string | null;
  processedBy?: string | null;
  createdAt: string;
}

export interface VendorDepositAccount {
  id: number;
  vendorName: string;
  vendorType: string;
  currency: string;
  currentBalance: string;
  totalCredited: string;
  totalUsed: string;
  notes?: string | null;
  lastTransactionAt?: string | null;
  createdAt: string;
  updatedAt: string;
  transactions: VendorDepositTransaction[];
}

export const refundKeys = {
  all: ['refunds'] as const,
  lists: () => [...refundKeys.all, 'list'] as const,
  detail: (id: number | string) => [...refundKeys.all, 'detail', String(id)] as const,
  references: (serviceType: RefundServiceType) =>
    [...refundKeys.all, 'references', serviceType] as const,
  vendorDeposits: () => [...refundKeys.all, 'vendor-deposits'] as const,
};

export function useVendorDeposits() {
  return useQuery({
    queryKey: refundKeys.vendorDeposits(),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: VendorDepositAccount[] }>(
        '/api/refunds/vendor-deposits'
      );
      return res.data || [];
    },
    staleTime: 60_000,
  });
}

export function useUseVendorDeposit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      amount,
      referenceNumber,
      description,
    }: {
      id: number;
      amount: number;
      referenceNumber?: string;
      description: string;
    }) => {
      return apiClient.post<{ success: boolean; data: VendorDepositAccount; message?: string }>(
        `/api/refunds/vendor-deposits/${id}/use`,
        { amount, referenceNumber, description }
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: refundKeys.vendorDeposits() });
    },
  });
}

export function useRefundReferences(serviceType: RefundServiceType, enabled = true) {
  return useQuery({
    queryKey: refundKeys.references(serviceType),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: RefundReferenceOption[] }>(
        `/api/refunds/references?serviceType=${encodeURIComponent(serviceType)}`
      );
      return res.data || [];
    },
    enabled: enabled && serviceType !== 'other',
    staleTime: 60_000,
  });
}

export function useRefunds() {
  return useQuery({
    queryKey: refundKeys.lists(),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: RefundRecord[] }>('/api/refunds');
      return res.data || [];
    },
    staleTime: 2 * 60 * 1000,
  });
}

export function useCreateRefund() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateRefundPayload) => {
      const res = await apiClient.post<{ success: boolean; data: RefundRecord; message?: string }>(
        '/api/refunds',
        payload
      );
      return res;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: refundKeys.lists() });
    },
  });
}

export function useUpdateRefund() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: UpdateRefundPayload) => {
      const res = await apiClient.patch<{ success: boolean; data: RefundRecord; message?: string }>(
        `/api/refunds/${id}`,
        body
      );
      return res;
    },
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: refundKeys.lists() });
      qc.invalidateQueries({ queryKey: refundKeys.detail(id) });
      qc.invalidateQueries({ queryKey: refundKeys.vendorDeposits() });
      qc.invalidateQueries({ queryKey: ['deposits'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      qc.invalidateQueries({ queryKey: ['analytics'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['bookings'] });
      qc.invalidateQueries({ queryKey: ['transportation-bookings'] });
      qc.invalidateQueries({ queryKey: ['service-orders'] });
      qc.invalidateQueries({ queryKey: ['muthowif-bookings'] });
    },
  });
}

export function useDeleteRefund() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      return apiClient.delete<{ success: boolean; message?: string }>(`/api/refunds/${id}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: refundKeys.lists() });
    },
  });
}
