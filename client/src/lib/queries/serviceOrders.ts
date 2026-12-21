import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient, API_ENDPOINTS } from '../api';

export type ProductType = 'visa_umrah' | 'siskopatuh' | 'visa_siskopatuh';
export type ServiceOrderStatus = 'draft' | 'submitted' | 'paid' | 'cancelled';

export type ServiceOrderProgressStatus =
  | 'menunggu_dokumen'
  | 'proses_approval_hotel'
  | 'hotel_approved'
  | 'sedang_diproses'
  | 'terbit'
  | 'selesai';

export interface ServiceOrderProgressEntry {
  status: ServiceOrderProgressStatus;
  updatedAt: string;
  notes?: string;
}

export interface ServiceOrderProgressHistoryItem {
  service: 'visa' | 'siskopatuh';
  status: ServiceOrderProgressStatus;
  notes?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface ServiceOrderProgressMeta {
  visa?: ServiceOrderProgressEntry;
  siskopatuh?: ServiceOrderProgressEntry;
  history?: ServiceOrderProgressHistoryItem[];
}

export const SERVICE_ORDER_PROGRESS_STEPS: Array<{
  value: ServiceOrderProgressStatus;
  step: number;
  label: string;
  shortLabel: string;
  badgeClass: string;
}> = [
  {
    value: 'menunggu_dokumen',
    step: 1,
    label: 'Menunggu Dokumen',
    shortLabel: 'Menunggu Dokumen',
    badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-200',
  },
  {
    value: 'proses_approval_hotel',
    step: 2,
    label: 'Proses Approval Hotel',
    shortLabel: 'Approval Hotel',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  {
    value: 'hotel_approved',
    step: 3,
    label: 'Hotel Approved',
    shortLabel: 'Hotel Approved',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  {
    value: 'sedang_diproses',
    step: 4,
    label: 'Sedang Diproses',
    shortLabel: 'Diproses',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  {
    value: 'terbit',
    step: 5,
    label: 'Terbit (Issued)',
    shortLabel: 'Terbit',
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-200',
  },
  {
    value: 'selesai',
    step: 6,
    label: 'Selesai',
    shortLabel: 'Selesai',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
];

export const SISKOPATUH_PROGRESS_STEPS: Array<{
  value: ServiceOrderProgressStatus;
  step: number;
  label: string;
  shortLabel: string;
  badgeClass: string;
}> = [
  {
    value: 'menunggu_dokumen',
    step: 1,
    label: 'Menunggu Dokumen',
    shortLabel: 'Menunggu Dokumen',
    badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-200',
  },
  {
    value: 'sedang_diproses',
    step: 2,
    label: 'Sedang Diproses',
    shortLabel: 'Diproses',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  {
    value: 'terbit',
    step: 3,
    label: 'Terbit (Issued)',
    shortLabel: 'Terbit',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
];

export function getProgressStepsForService(service: 'visa' | 'siskopatuh') {
  return service === 'siskopatuh' ? SISKOPATUH_PROGRESS_STEPS : SERVICE_ORDER_PROGRESS_STEPS;
}

export function getProgressStepMeta(
  status?: string | null,
  service: 'visa' | 'siskopatuh' = 'visa'
) {
  const steps = getProgressStepsForService(service);
  return steps.find((s) => s.value === status) || steps[0];
}

export function getServiceOrderProgressStatus(
  meta: VisaMeta | null | undefined,
  service: 'visa' | 'siskopatuh'
): ServiceOrderProgressStatus {
  return meta?.progress?.[service]?.status || 'menunggu_dokumen';
}

export function formatServiceProductLabel(productType?: string | null): string {
  switch (productType) {
    case 'visa_siskopatuh':
      return 'Visa Umrah + SISKOPATUH';
    case 'visa_umrah':
      return 'Visa Umrah';
    case 'siskopatuh':
      return 'SISKOPATUH';
    default:
      return productType ? productType.replace(/_/g, ' ') : '-';
  }
}

export interface ServiceOrderBundleItem {
  productType: 'visa_umrah' | 'siskopatuh' | 'brn';
  name: string;
  description?: string;
  pax: number;
  unitPriceUSD: number;
  lineTotalUSD: number;
}

export interface ServiceOrderBrnMeta {
  enabled: boolean;
  pricePerNightSAR: number;
  nights: number;
  perPaxSAR: number;
  totalSAR: number;
  perPaxUSD: number;
  totalUSD: number;
}

export interface ServiceOrderListItem {
  id: number;
  number: string;
  productType: ProductType;
  status: ServiceOrderStatus;
  clientId: number;
  clientName: string;
  groupLeaderName: string;
  groupLeaderPhone: string;
  totalPeople: number;
  unitPriceUSD: string;
  totalPriceUSD: string;
  totalPriceSAR: string;
  departureDate: string;
  returnDate: string;
  createdAt: string;
  meta?: VisaMeta | null;
  customLaRequestId?: number;
}

export type VisaMeta = {
  hotelMakkah?: { name: string; checkIn: string; checkOut: string };
  hotelMadinah?: { name: string; checkIn: string; checkOut: string };
  transportation?: {
    route1: string; // Airport - Hotel
    route1Vehicle: string;
    route2: string; // City - City
    route2Vehicle: string;
    route3: string; // Hotel - Airport
    route3Vehicle: string;
  };
  jamaah?: Array<{ name: string; passportNo: string; gender: string }>;
  googleDriveLink?: string;
  bundleItems?: ServiceOrderBundleItem[];
  brn?: ServiceOrderBrnMeta;
  progress?: ServiceOrderProgressMeta;
};

export interface CreateServiceOrderData {
  clientId: number;
  productType: ProductType;
  groupLeaderName: string;
  groupLeaderPhone?: string;
  totalPeople: number;
  unitPriceUSD: number;
  departureDate: string; // ISO date
  returnDate: string; // ISO date
  notes?: string;
  meta?: VisaMeta | null;
}

export interface ServiceOrderChecklist {
  id?: number;
  serviceOrderId: number;
  items: Record<string, boolean & { note?: string }> | any; // flexible
  remarks?: string | null;
}

export const serviceOrderKeys = {
  all: ['service-orders'] as const,
  lists: () => [...serviceOrderKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...serviceOrderKeys.lists(), { filters }] as const,
  details: () => [...serviceOrderKeys.all, 'detail'] as const,
  detail: (id: string | number) => [...serviceOrderKeys.details(), id.toString()] as const,
  checklist: (id: string | number) => [...serviceOrderKeys.detail(id), 'checklist'] as const,
};

export function useServiceOrders(_clientId?: number, _unlinked?: boolean) {
  return useQuery({
    queryKey: serviceOrderKeys.lists(),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: ServiceOrderListItem[] }>(
        `${API_ENDPOINTS.SERVICE_ORDERS}?limit=500`
      );
      return res.data;
    },
    staleTime: 5 * 60 * 1000,
  });
}

export function useUpdateServiceOrderProgress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      service,
      status,
      notes,
    }: {
      id: string | number;
      service: 'visa' | 'siskopatuh';
      status: ServiceOrderProgressStatus;
      notes?: string;
    }) => {
      const res = await apiClient.patch<{ success: boolean; data: any; message?: string }>(
        `${API_ENDPOINTS.SERVICE_ORDER_BY_ID(id)}/progress`,
        { service, status, notes }
      );
      return res;
    },
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.detail(id) });
      qc.invalidateQueries({ queryKey: serviceOrderKeys.lists() });
    },
  });
}

export function useServiceOrder(id: string | number) {
  return useQuery({
    queryKey: serviceOrderKeys.detail(id),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: { order: any; client: any } }>(API_ENDPOINTS.SERVICE_ORDER_BY_ID(id));
      
      // Combine order and client data into a single object
      const { order, client } = res.data;
      return {
        ...order,
        clientName: client?.name || null,
        clientEmail: client?.email || null,
        clientPhone: client?.phone || null,
        clientAddress: client?.address || null,
      };
    },
    enabled: !!id,
    staleTime: 5 * 60 * 1000,
  });
}

export function useCreateServiceOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: CreateServiceOrderData) => {
      const payload = {
        clientId: data.clientId,
        productType: data.productType,
        groupLeaderName: data.groupLeaderName,
        groupLeaderPhone: data.groupLeaderPhone || null,
        totalPeople: data.totalPeople,
        unitPriceUSD: data.unitPriceUSD,
        departureDate: data.departureDate,
        returnDate: data.returnDate,
        notes: data.notes || null,
        meta: data.meta || null,
      };
      const res = await apiClient.post<{ success: boolean; data: any }>(API_ENDPOINTS.SERVICE_ORDERS, payload);
      return res.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.lists() });
    },
  });
}

export function useUpdateServiceOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string | number; data: Partial<CreateServiceOrderData> }) => {
      const payload = {
        ...data,
        departureDate: data.departureDate,
        returnDate: data.returnDate,
      };
      const res = await apiClient.patch<{ success: boolean; data: any }>(API_ENDPOINTS.SERVICE_ORDER_BY_ID(id), payload);
      return res.data;
    },
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.lists() });
      qc.invalidateQueries({ queryKey: serviceOrderKeys.detail(variables.id) });
    },
  });
}

export function useDeleteServiceOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string | number) => {
      const res = await apiClient.delete<{ success: boolean; message: string }>(API_ENDPOINTS.SERVICE_ORDER_BY_ID(id));
      return res;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.lists() });
    },
  });
}

export function useChecklist(id: string | number) {
  return useQuery({
    queryKey: serviceOrderKeys.checklist(id),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: ServiceOrderChecklist | null }>(API_ENDPOINTS.SERVICE_ORDER_CHECKLIST(id));
      return res.data || null;
    },
    enabled: !!id,
  });
}

export function useUpsertChecklist(id: string | number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (checklist: ServiceOrderChecklist) => {
      const res = await apiClient.post<{ success: boolean; data: ServiceOrderChecklist }>(API_ENDPOINTS.SERVICE_ORDER_CHECKLIST(id), checklist);
      return res.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.checklist(id) });
    },
  });
}

// Generate invoice for service order
export function useGenerateServiceOrderInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ serviceOrderId, customDueDate, customInvoiceDate, sendEmail, sendWhatsApp }: { 
      serviceOrderId: string | number; 
      customDueDate: string; 
      customInvoiceDate?: string; 
      sendEmail?: boolean;
      sendWhatsApp?: boolean;
    }) => {
      const response = await apiClient.post<{
        success: boolean;
        message: string;
        data: { number?: string; id: string };
        downloadUrl: string;
      }>(API_ENDPOINTS.SERVICE_ORDER_GENERATE_INVOICE(serviceOrderId), {
        customDueDate,
        customInvoiceDate,
        sendEmail,
        sendWhatsApp,
      });
      
      // Auto-download the PDF if invoice number is available
      const invoiceNumber = response.data?.number;
      if (invoiceNumber) {
        try {
          const filename = `service-order-invoice-${invoiceNumber}.pdf`;
          await apiClient.downloadFile(`/api/invoices/by-number/${invoiceNumber}`, filename);
        } catch (downloadErr) {
          console.warn('Auto-download service order invoice failed:', downloadErr);
        }
      }
      
      return response;
    },
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.detail(variables.serviceOrderId) });
      qc.invalidateQueries({ queryKey: [...serviceOrderKeys.detail(variables.serviceOrderId), 'invoice'] });
      qc.invalidateQueries({ queryKey: [...serviceOrderKeys.detail(variables.serviceOrderId), 'billing'] });
      qc.invalidateQueries({ queryKey: serviceOrderKeys.lists() });
    },
  });
}

// Get existing invoice for service order
export function useServiceOrderInvoice(serviceOrderId: string | number) {
  return useQuery({
    queryKey: [...serviceOrderKeys.detail(serviceOrderId), 'invoice'],
    queryFn: async () => {
      const response = await apiClient.get<{
        success: boolean;
        data: {
          id: number;
          number: string;
          serviceOrderId: number;
          amount: string;
          currency: string;
          issueDate: string;
          dueDate: string;
          status: string;
          pdfUrl: string;
        };
      }>(API_ENDPOINTS.SERVICE_ORDER_GET_INVOICE(serviceOrderId));
      return response.data;
    },
    enabled: !!serviceOrderId,
    retry: false, // Don't retry if invoice doesn't exist
  });
}

// Regenerate invoice for service order
export function useRegenerateServiceOrderInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ serviceOrderId, customDueDate, customInvoiceDate, sendEmail, sendWhatsApp }: { 
      serviceOrderId: string | number; 
      customDueDate: string; 
      customInvoiceDate?: string; 
      sendEmail?: boolean;
      sendWhatsApp?: boolean;
    }) => {
      const response = await apiClient.post<{
        success: boolean;
        message: string;
        data: { number?: string; id: string };
        downloadUrl: string;
      }>(API_ENDPOINTS.SERVICE_ORDER_REGENERATE_INVOICE(serviceOrderId), {
        customDueDate,
        customInvoiceDate,
        sendEmail,
        sendWhatsApp,
      });
      
      // Auto-download the PDF if invoice number is available
      const invoiceNumber = response.data?.number;
      if (invoiceNumber) {
        try {
          const filename = `service-order-invoice-${invoiceNumber}.pdf`;
          await apiClient.downloadFile(`/api/invoices/by-number/${invoiceNumber}`, filename);
        } catch (downloadErr) {
          console.warn('Auto-download service order invoice failed:', downloadErr);
        }
      }
      
      return response;
    },
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.detail(variables.serviceOrderId) });
      qc.invalidateQueries({ queryKey: [...serviceOrderKeys.detail(variables.serviceOrderId), 'invoice'] });
      qc.invalidateQueries({ queryKey: [...serviceOrderKeys.detail(variables.serviceOrderId), 'billing'] });
      qc.invalidateQueries({ queryKey: serviceOrderKeys.lists() });
    },
  });
}

// Update service order status
export function useUpdateServiceOrderStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ serviceOrderId, status }: { 
      serviceOrderId: string | number; 
      status: ServiceOrderStatus; 
    }) => {
      const response = await apiClient.patch<{
        success: boolean;
        message: string;
        data: ServiceOrderListItem;
      }>(API_ENDPOINTS.SERVICE_ORDER_UPDATE_STATUS(serviceOrderId), {
        status
      });
      
      return response;
    },
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.detail(variables.serviceOrderId) });
      qc.invalidateQueries({ queryKey: serviceOrderKeys.lists() });
    },
  });
}

export interface ServiceOrderPaymentItem {
  id: number;
  invoiceId: number;
  amount: string;
  currency: string;
  method: string;
  referenceNumber: string | null;
  paidAt: string;
  status: string;
  meta: { description?: string } | null;
}

export interface ServiceOrderReceiptItem {
  id: number;
  number: string;
  totalAmount: string;
  paidAmount: string;
  balanceDue: string;
  currency: string;
  payerName: string;
  pdfUrl: string | null;
  createdAt: string;
}

export interface ServiceOrderBillingData {
  order: any;
  client: {
    id: number;
    name: string;
    email: string;
    phone?: string;
    depositBalance?: string;
  } | null;
  invoice: {
    id: number;
    number: string;
    amount: string;
    paidAmount: string;
    status: string;
    issueDate: string;
    dueDate: string;
    pdfUrl: string | null;
  } | null;
  payments: ServiceOrderPaymentItem[];
  receipts: ServiceOrderReceiptItem[];
  summary: {
    totalAmount: number;
    paidAmount: number;
    remainingBalance: number;
    paymentStatus: 'unpaid' | 'partial' | 'paid';
    currency: string;
    clientDepositBalance: number;
  };
}

export interface PayServiceOrderData {
  serviceOrderId: string | number;
  amount: number;
  method: 'bank_transfer' | 'deposit' | 'cash';
  referenceNumber?: string;
  description?: string;
  autoGenerateReceipt?: boolean;
  sendEmail?: boolean;
  sendWhatsApp?: boolean;
}

// Get billing, payment records, and receipts for service order
export function useServiceOrderBilling(serviceOrderId: string | number) {
  return useQuery({
    queryKey: [...serviceOrderKeys.detail(serviceOrderId), 'billing'],
    queryFn: async () => {
      const response = await apiClient.get<{
        success: boolean;
        data: ServiceOrderBillingData;
      }>(API_ENDPOINTS.SERVICE_ORDER_BILLING(serviceOrderId));
      return response.data;
    },
    enabled: !!serviceOrderId,
  });
}

// Record payment for service order
export function usePayServiceOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: PayServiceOrderData) => {
      const response = await apiClient.post<{
        success: boolean;
        message: string;
        data: any;
      }>(API_ENDPOINTS.SERVICE_ORDER_PAY(data.serviceOrderId), {
        amount: data.amount,
        method: data.method,
        referenceNumber: data.referenceNumber,
        description: data.description,
        autoGenerateReceipt: data.autoGenerateReceipt !== false,
        sendEmail: data.sendEmail,
        sendWhatsApp: data.sendWhatsApp,
      });
      return response.data;
    },
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.detail(variables.serviceOrderId) });
      qc.invalidateQueries({ queryKey: [...serviceOrderKeys.detail(variables.serviceOrderId), 'billing'] });
      qc.invalidateQueries({ queryKey: [...serviceOrderKeys.detail(variables.serviceOrderId), 'invoice'] });
      qc.invalidateQueries({ queryKey: serviceOrderKeys.lists() });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['receipts'] });
    },
  });
}

// Delete / cancel a service order payment
export function useDeleteServiceOrderPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ serviceOrderId, paymentId }: { serviceOrderId: string | number; paymentId: string | number }) => {
      const response = await apiClient.delete<{
        success: boolean;
        message: string;
      }>(API_ENDPOINTS.SERVICE_ORDER_DELETE_PAYMENT(serviceOrderId, paymentId));
      return response;
    },
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: serviceOrderKeys.detail(variables.serviceOrderId) });
      qc.invalidateQueries({ queryKey: [...serviceOrderKeys.detail(variables.serviceOrderId), 'billing'] });
      qc.invalidateQueries({ queryKey: [...serviceOrderKeys.detail(variables.serviceOrderId), 'invoice'] });
      qc.invalidateQueries({ queryKey: serviceOrderKeys.lists() });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['receipts'] });
    },
  });
}