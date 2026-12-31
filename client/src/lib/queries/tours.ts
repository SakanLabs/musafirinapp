import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api';

export interface TourItineraryStep {
  title: string;
  description?: string;
  duration?: string;
}

export interface TourPackageVehicle {
  id?: number;
  tourPackageId?: number;
  vehicleType: string;
  vehicleName: string;
  minPax: number;
  maxPax: number;
  pricingMode: 'per_vehicle' | 'per_pax';
  costPrice: string | number;
  sellingPrice: string | number;
  agentPrice: string | number;
  currency: string;
  isActive: boolean;
  sortOrder?: number;
}

export interface TourPackageAddon {
  id?: number;
  tourPackageId?: number;
  name: string;
  description?: string | null;
  pricingMode: 'per_group' | 'per_pax';
  costPrice: string | number;
  sellingPrice: string | number;
  agentPrice: string | number;
  currency: string;
  isActive: boolean;
  sortOrder?: number;
}

export interface TourPackage {
  id: number;
  slug: string;
  title: string;
  shortDescription: string | null;
  description: string | null;
  city: string;
  category: string;
  duration: string;
  pickupArea: string | null;
  coverImageUrl: string | null;
  galleryUrls: string[];
  highlights: string[];
  itinerary: TourItineraryStep[];
  included: string[];
  excluded: string[];
  notes: string[];
  isFeatured: boolean;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  vehicles: TourPackageVehicle[];
  addons: TourPackageAddon[];
}

export interface TourPackagePayload {
  title: string;
  slug?: string;
  shortDescription?: string;
  description?: string;
  city: string;
  category: string;
  duration: string;
  pickupArea?: string;
  coverImageUrl?: string | null;
  galleryUrls: string[];
  highlights: string[];
  itinerary: TourItineraryStep[];
  included: string[];
  excluded: string[];
  notes: string[];
  isFeatured: boolean;
  isActive: boolean;
  sortOrder: number;
  vehicles: TourPackageVehicle[];
  addons: TourPackageAddon[];
}

export interface TourBookingSelectedAddon {
  id?: number;
  name: string;
  pricingMode: string;
  unitPrice: number;
  quantity: number;
  subtotal: number;
}

export interface CustomTourDetails {
  startCity?: string;
  destinations?: string;
  duration?: string;
  preferredVehicle?: string;
  needsMuthowif?: boolean;
  notes?: string;
}

export interface TourLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface TourInvoice {
  id: number;
  number: string;
  tourBookingId: number;
  amount: string;
  paidAmount: string;
  currency: string;
  issueDate: string;
  dueDate: string;
  status: 'draft' | 'sent' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled';
  items: TourLineItem[];
  notes: string | null;
  pdfUrl: string | null;
  meta?: Record<string, any> | null;
  createdAt: string;
  updatedAt: string;
}

export interface TourPayment {
  id: number;
  invoiceId: number;
  amount: string;
  currency: string;
  method: 'bank_transfer' | 'deposit' | 'cash' | string;
  referenceNumber: string | null;
  paidAt: string;
  status: string;
  meta: Record<string, any> | null;
  termin: number;
  terminLabel: string;
  receiptNumber: string | null;
  receiptUrl: string | null;
}

export interface TourReceipt {
  id: number;
  number: string;
  tourBookingId: number;
  tourInvoiceId: number | null;
  paymentId: number | null;
  totalAmount: string;
  paidAmount: string;
  balanceDue: string;
  currency: string;
  issueDate: string;
  payerName: string;
  notes: string | null;
  pdfUrl: string | null;
  meta: Record<string, any> | null;
  createdAt: string;
}

export interface TourBillingData {
  booking: TourBooking;
  client: { id: number; name: string; email?: string | null; phone?: string | null; depositBalance?: string } | null;
  invoice: TourInvoice | null;
  payments: TourPayment[];
  receipts: TourReceipt[];
  defaultItems: TourLineItem[];
  summary: {
    totalAmount: number;
    paidAmount: number;
    remainingBalance: number;
    paymentStatus: 'unpaid' | 'partial' | 'paid';
    currency: string;
    clientDepositBalance: number;
  };
}

export interface TourBooking {
  id: number;
  number: string;
  bookingType: 'package' | 'custom';
  tourPackageId: number | null;
  tourTitleSnapshot: string;
  clientId: number | null;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  userType: 'direct' | 'agent' | string;
  tourDate: string;
  pickupTime: string | null;
  pickupLocation: string | null;
  paxCount: number;
  vehicleOptionId: number | null;
  vehicleNameSnapshot: string | null;
  selectedAddons: TourBookingSelectedAddon[];
  customDetails: CustomTourDetails | null;
  totalAmount: string;
  costAmount: string;
  currency: string;
  status: 'pending' | 'quoted' | 'confirmed' | 'completed' | 'cancelled';
  paymentStatus: 'unpaid' | 'partial' | 'paid';
  driverName: string | null;
  driverPhone: string | null;
  vehiclePlateNumber: string | null;
  muthowifName: string | null;
  notes: string | null;
  meta: Record<string, any> | null;
  createdAt: string;
  updatedAt: string;
  tourPackage?: TourPackage | null;
  client?: { id: number; name: string; email?: string | null; phone?: string | null } | null;
  invoiceNumber?: string | null;
  invoiceStatus?: string | null;
  paidAmount?: string;
  receiptsCount?: number;
}

export const tourKeys = {
  all: ['tours'] as const,
  list: () => [...tourKeys.all, 'list'] as const,
  detail: (id: number) => [...tourKeys.all, 'detail', id] as const,
  bookings: ['tourBookings'] as const,
  bookingsList: () => [...tourKeys.bookings, 'list'] as const,
  bookingDetail: (id: number) => [...tourKeys.bookings, 'detail', id] as const,
  bookingBilling: (id: number) => [...tourKeys.bookings, 'billing', id] as const,
};

export function useTourPackages() {
  return useQuery({
    queryKey: tourKeys.list(),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: TourPackage[] }>('/api/tours');
      return res.data || [];
    },
  });
}

export function useTourPackage(id: number) {
  return useQuery({
    queryKey: tourKeys.detail(id),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: TourPackage }>(`/api/tours/${id}`);
      return res.data;
    },
    enabled: Number.isInteger(id) && id > 0,
  });
}

export function useCreateTourPackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: TourPackagePayload) =>
      apiClient.post<{ success: boolean; data: TourPackage }>('/api/tours', payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: tourKeys.all });
    },
  });
}

export function useUpdateTourPackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: TourPackagePayload }) =>
      apiClient.put<{ success: boolean; data: TourPackage }>(`/api/tours/${id}`, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: tourKeys.all });
      queryClient.invalidateQueries({ queryKey: tourKeys.detail(variables.id) });
    },
  });
}

export function useDeactivateTourPackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiClient.delete<{ success: boolean; message: string }>(`/api/tours/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: tourKeys.all });
    },
  });
}

export function useUploadTourImage() {
  return useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiClient.uploadFile<{ success: boolean; url: string }>(
        '/api/tours/upload-image',
        formData
      );
      return res.url;
    },
  });
}

export function useTourBookings() {
  return useQuery({
    queryKey: tourKeys.bookingsList(),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: TourBooking[] }>('/api/tour-bookings');
      return res.data || [];
    },
  });
}

export function useTourBooking(id: number) {
  return useQuery({
    queryKey: tourKeys.bookingDetail(id),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: TourBooking }>(`/api/tour-bookings/${id}`);
      return res.data;
    },
    enabled: Number.isInteger(id) && id > 0,
  });
}

export function useUpdateTourBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<TourBooking> }) =>
      apiClient.patch<{ success: boolean; data: TourBooking }>(`/api/tour-bookings/${id}`, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: tourKeys.bookings });
      queryClient.invalidateQueries({ queryKey: tourKeys.bookingDetail(variables.id) });
      queryClient.invalidateQueries({ queryKey: tourKeys.bookingBilling(variables.id) });
    },
  });
}

export function useTourBookingBilling(id: number) {
  return useQuery({
    queryKey: tourKeys.bookingBilling(id),
    queryFn: async () => {
      const res = await apiClient.get<{ success: boolean; data: TourBillingData }>(
        `/api/tour-bookings/${id}/billing`
      );
      return res.data;
    },
    enabled: Number.isInteger(id) && id > 0,
  });
}

export function useCreateTourInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: number;
      data: {
        items?: TourLineItem[];
        discount?: number;
        dueDate?: string;
        amount?: number;
        costAmount?: number;
        notes?: string;
        sendEmail?: boolean;
        sendWhatsApp?: boolean;
      };
    }) => apiClient.post<{ success: boolean; data: TourInvoice }>(`/api/tour-bookings/${id}/invoice`, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: tourKeys.bookings });
      queryClient.invalidateQueries({ queryKey: tourKeys.bookingDetail(variables.id) });
      queryClient.invalidateQueries({ queryKey: tourKeys.bookingBilling(variables.id) });
    },
  });
}

export function usePayTourBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: number;
      data: {
        amount: number;
        method: 'bank_transfer' | 'deposit' | 'cash';
        referenceNumber?: string;
        description?: string;
        autoGenerateReceipt?: boolean;
      };
    }) => apiClient.post<{ success: boolean; data: any }>(`/api/tour-bookings/${id}/pay`, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: tourKeys.bookings });
      queryClient.invalidateQueries({ queryKey: tourKeys.bookingDetail(variables.id) });
      queryClient.invalidateQueries({ queryKey: tourKeys.bookingBilling(variables.id) });
    },
  });
}

export function useDeleteTourPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, paymentId }: { id: number; paymentId: number }) =>
      apiClient.delete<{ success: boolean; message: string }>(
        `/api/tour-bookings/${id}/payments/${paymentId}`
      ),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: tourKeys.bookings });
      queryClient.invalidateQueries({ queryKey: tourKeys.bookingDetail(variables.id) });
      queryClient.invalidateQueries({ queryKey: tourKeys.bookingBilling(variables.id) });
    },
  });
}
