import { db } from '../db';
import {
  bookings,
  bookingItems,
  bookingItemPricingPeriods,
  operationalCosts,
  hotelCostTemplates,
  refunds,
} from '../db/schema';
import { eq, gte, lte, and, sql, desc, asc } from 'drizzle-orm';

export interface RevenueData {
  totalRevenue: number;
  revenueByPeriod: Array<{
    period: string;
    revenue: number;
  }>;
  revenueByCity: Array<{
    city: string;
    revenue: number;
    bookingCount: number;
    averageBookingValue: number;
  }>;
  revenueTrend: Array<{
    date: string;
    revenue: number;
    bookingCount: number;
  }>;
}

export interface ProfitData {
  grossProfit: number;
  netProfit: number;
  profitMargin: number;
  totalRevenue: number;
  totalHotelCosts: number;
  totalAdditionalCosts: number;
  profitByPeriod: Array<{
    period: string;
    grossProfit: number;
    netProfit: number;
    revenue: number;
    hotelCosts: number;
    additionalCosts: number;
  }>;
  profitByCity: Array<{
    city: string;
    grossProfit: number;
    netProfit: number;
    revenue: number;
    hotelCosts: number;
    additionalCosts: number;
  }>;
  costBreakdown?: Array<{
    costType: string;
    amount: number;
    percentage: number;
  }>;
}

export interface AnalyticsFilters {
  startDate?: Date;
  endDate?: Date;
  city?: string;
  status?: string;
}

export class AnalyticsService {
  private refundSarSumSql() {
    return sql<number>`COALESCE(SUM(
      CASE
        WHEN UPPER(${refunds.currency}) = 'SAR' THEN CAST(${refunds.refundAmount} AS DECIMAL)
        WHEN UPPER(${refunds.currency}) = 'USD' THEN CAST(${refunds.refundAmount} AS DECIMAL) * 3.75
        WHEN UPPER(${refunds.currency}) = 'IDR' THEN CAST(${refunds.refundAmount} AS DECIMAL) / COALESCE(NULLIF(CAST(${refunds.exchangeRate} AS DECIMAL), 0), 4500)
        ELSE 0
      END
    ), 0)`;
  }

  private buildRefundConditions(direction: 'to_customer' | 'from_vendor', filters: AnalyticsFilters) {
    const conditions = [
      eq(refunds.direction, direction),
      eq(refunds.status, 'completed'),
    ];
    if (filters.startDate) {
      conditions.push(sql`COALESCE(${refunds.refundedAt}, ${refunds.createdAt}) >= ${filters.startDate}`);
    }
    if (filters.endDate) {
      conditions.push(sql`COALESCE(${refunds.refundedAt}, ${refunds.createdAt}) <= ${filters.endDate}`);
    }
    return and(...conditions);
  }

  /**
   * Get comprehensive revenue data with filtering options
   */
  async getRevenueData(filters: AnalyticsFilters = {}): Promise<RevenueData> {
    const whereConditions = this.buildWhereConditions(filters);

    // Total revenue query (confirmed bookings only)
    const totalRevenueWhere = (() => {
      const conds = [eq(bookings.bookingStatus, 'confirmed')];
      if (whereConditions) conds.unshift(whereConditions);
      return and(...conds);
    })();

    const totalRevenueResult = await db
      .select({
        totalRevenue: sql<number>`COALESCE(SUM(${bookings.totalAmount}), 0)`,
      })
      .from(bookings)
      .where(totalRevenueWhere);

    const grossTotalRevenue = Number(totalRevenueResult[0]?.totalRevenue || 0);

    // Deduct completed outbound refunds (to_customer) from revenue
    const outboundRefundWhere = this.buildRefundConditions('to_customer', filters);
    const totalRefundResult = filters.city
      ? await db
          .select({ total: this.refundSarSumSql() })
          .from(refunds)
          .innerJoin(bookings, eq(bookings.id, refunds.referenceId))
          .where(and(outboundRefundWhere, eq(refunds.serviceType, 'hotel'), sql`${bookings.city} = ${filters.city}`))
      : await db
          .select({ total: this.refundSarSumSql() })
          .from(refunds)
          .where(outboundRefundWhere);

    const totalOutboundRefunds = Number(totalRefundResult[0]?.total || 0);
    const totalRevenue = Math.max(0, Number((grossTotalRevenue - totalOutboundRefunds).toFixed(2)));

    // Hotel refunds by city (for city breakdown deduction)
    const refundsByCityRows = await db
      .select({
        city: bookings.city,
        refundTotal: this.refundSarSumSql(),
      })
      .from(refunds)
      .innerJoin(bookings, eq(bookings.id, refunds.referenceId))
      .where(and(outboundRefundWhere, eq(refunds.serviceType, 'hotel')))
      .groupBy(bookings.city);
    const refundsByCityMap = new Map(
      refundsByCityRows.map((r) => [r.city, Number(r.refundTotal || 0)])
    );

    // Revenue by city
    const revenueByCityResult = await db
      .select({
        city: bookings.city,
        revenue: sql<number>`COALESCE(SUM(${bookings.totalAmount}), 0)`,
        bookingCount: sql<number>`COUNT(*)`,
      })
      .from(bookings)
      .where(whereConditions)
      .groupBy(bookings.city)
      .orderBy(desc(sql`SUM(${bookings.totalAmount})`));

    const revenueByCity = revenueByCityResult.map(row => {
      const cityRefund = refundsByCityMap.get(row.city) || 0;
      const revenue = Math.max(0, Number((Number(row.revenue) - cityRefund).toFixed(2)));
      const bookingCount = Number(row.bookingCount);
      const averageBookingValue = bookingCount > 0 ? revenue / bookingCount : 0;
      
      return {
        city: row.city,
        revenue,
        bookingCount,
        averageBookingValue,
      };
    });

    // Revenue trend (last 30 days)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const revenueTrendResult = await db
      .select({
        date: sql<string>`DATE(${bookings.createdAt})`,
        revenue: sql<number>`COALESCE(SUM(${bookings.totalAmount}), 0)`,
        bookingCount: sql<number>`COUNT(*)`,
      })
      .from(bookings)
      .where(
        and(
          whereConditions,
          gte(bookings.createdAt, thirtyDaysAgo)
        )
      )
      .groupBy(sql`DATE(${bookings.createdAt})`)
      .orderBy(asc(sql`DATE(${bookings.createdAt})`));

    const refundsByDateRows = await db
      .select({
        date: sql<string>`DATE(COALESCE(${refunds.refundedAt}, ${refunds.createdAt}))`,
        refundTotal: this.refundSarSumSql(),
      })
      .from(refunds)
      .where(and(outboundRefundWhere, sql`COALESCE(${refunds.refundedAt}, ${refunds.createdAt}) >= ${thirtyDaysAgo}`))
      .groupBy(sql`DATE(COALESCE(${refunds.refundedAt}, ${refunds.createdAt}))`);
    const refundsByDateMap = new Map(
      refundsByDateRows.map((r) => [String(r.date), Number(r.refundTotal || 0)])
    );

    const revenueTrend = revenueTrendResult.map(row => {
      const dayRefund = refundsByDateMap.get(String(row.date)) || 0;
      return {
        date: row.date,
        revenue: Math.max(0, Number((Number(row.revenue) - dayRefund).toFixed(2))),
        bookingCount: Number(row.bookingCount),
      };
    });

    // Revenue by period (monthly for current year)
    const startOfYear = new Date(new Date().getFullYear(), 0, 1);
    const revenueByPeriodResult = await db
      .select({
        period: sql<string>`TO_CHAR(${bookings.createdAt}, 'YYYY-MM')`,
        revenue: sql<number>`COALESCE(SUM(${bookings.totalAmount}), 0)`,
      })
      .from(bookings)
      .where(
        and(
          whereConditions,
          gte(bookings.createdAt, startOfYear)
        )
      )
      .groupBy(sql`TO_CHAR(${bookings.createdAt}, 'YYYY-MM')`)
      .orderBy(asc(sql`TO_CHAR(${bookings.createdAt}, 'YYYY-MM')`));

    const refundsByPeriodRows = await db
      .select({
        period: sql<string>`TO_CHAR(COALESCE(${refunds.refundedAt}, ${refunds.createdAt}), 'YYYY-MM')`,
        refundTotal: this.refundSarSumSql(),
      })
      .from(refunds)
      .where(and(outboundRefundWhere, sql`COALESCE(${refunds.refundedAt}, ${refunds.createdAt}) >= ${startOfYear}`))
      .groupBy(sql`TO_CHAR(COALESCE(${refunds.refundedAt}, ${refunds.createdAt}), 'YYYY-MM')`);
    const refundsByPeriodMap = new Map(
      refundsByPeriodRows.map((r) => [r.period, Number(r.refundTotal || 0)])
    );

    const revenueByPeriod = revenueByPeriodResult.map(row => {
      const periodRefund = refundsByPeriodMap.get(row.period) || 0;
      return {
        period: row.period,
        revenue: Math.max(0, Number((Number(row.revenue) - periodRefund).toFixed(2))),
      };
    });

    return {
      totalRevenue,
      revenueByPeriod,
      revenueByCity,
      revenueTrend,
    };
  }

  /**
   * Get comprehensive profit data with cost breakdown
   */
  async getProfitData(filters: AnalyticsFilters = {}): Promise<ProfitData> {
    const whereConditions = this.buildWhereConditions(filters);

    // Revenue from confirmed bookings minus completed outbound refunds
    const revenueWhere = (() => {
      const conds = [eq(bookings.bookingStatus, 'confirmed')];
      if (whereConditions) conds.unshift(whereConditions);
      return and(...conds);
    })();

    const revenueResult = await db
      .select({ totalRevenue: sql<number>`COALESCE(SUM(${bookings.totalAmount}), 0)` })
      .from(bookings)
      .where(revenueWhere);

    const grossRevenue = Number(revenueResult[0]?.totalRevenue || 0);

    const outboundRefundWhere = this.buildRefundConditions('to_customer', filters);
    const [outboundRefundRes] = filters.city
      ? await db
          .select({ total: this.refundSarSumSql() })
          .from(refunds)
          .innerJoin(bookings, eq(bookings.id, refunds.referenceId))
          .where(and(outboundRefundWhere, eq(refunds.serviceType, 'hotel'), sql`${bookings.city} = ${filters.city}`))
      : await db
          .select({ total: this.refundSarSumSql() })
          .from(refunds)
          .where(outboundRefundWhere);
    const totalOutboundRefunds = Number(outboundRefundRes?.total || 0);
    const totalRevenue = Math.max(0, Number((grossRevenue - totalOutboundRefunds).toFixed(2)));

    // Vendor refunds received back reduce net hotel/vendor costs
    const vendorRefundWhere = this.buildRefundConditions('from_vendor', filters);
    const [vendorRefundRes] = await db
      .select({ total: this.refundSarSumSql() })
      .from(refunds)
      .where(vendorRefundWhere);
    const totalVendorRefunds = Number(vendorRefundRes?.total || 0);

    // Hotel costs: non-period items (nights * roomCount * hotelCostPrice) - only for confirmed bookings
    const nonPeriodWhere = (() => {
      const conds = [eq(bookingItems.hasPricingPeriods, false), eq(bookings.bookingStatus, 'confirmed')];
      if (whereConditions) conds.unshift(whereConditions);
      return and(...conds);
    })();

    const hotelCostNonPeriodResult = await db
      .select({
        totalHotelCostsNonPeriod: sql<number>`
          COALESCE(
            SUM(
              (DATE_PART('day', ${bookings.checkOut} - ${bookings.checkIn})) 
              * ${bookingItems.hotelCostPrice} 
              * ${bookingItems.roomCount}
            ), 0
          )
        `
      })
      .from(bookingItems)
      .innerJoin(bookings, eq(bookings.id, bookingItems.bookingId))
      .where(nonPeriodWhere);

    const totalHotelCostsNonPeriod = Number(hotelCostNonPeriodResult[0]?.totalHotelCostsNonPeriod || 0);

    // Hotel costs: period-based items (nights * roomCount * hotelCostPrice) - only for confirmed bookings
    const periodWhere = (() => {
      const conds = [eq(bookingItems.hasPricingPeriods, true), eq(bookings.bookingStatus, 'confirmed')];
      if (whereConditions) conds.unshift(whereConditions);
      return and(...conds);
    })();

    const hotelCostPeriodResult = await db
      .select({
        totalHotelCostsPeriod: sql<number>`
          COALESCE(
            SUM(
              ${bookingItemPricingPeriods.nights} 
              * ${bookingItemPricingPeriods.hotelCostPrice} 
              * ${bookingItems.roomCount}
            ), 0
          )
        `
      })
      .from(bookingItemPricingPeriods)
      .innerJoin(bookingItems, eq(bookingItems.id, bookingItemPricingPeriods.bookingItemId))
      .innerJoin(bookings, eq(bookings.id, bookingItems.bookingId))
      .where(periodWhere);

    const totalHotelCostsPeriod = Number(hotelCostPeriodResult[0]?.totalHotelCostsPeriod || 0);

    const totalHotelCosts = Math.max(
      0,
      Number((totalHotelCostsNonPeriod + totalHotelCostsPeriod - totalVendorRefunds).toFixed(2))
    );

    // Get additional operational costs (kept for breakdown but excluded from net profit)
    const additionalCostsQuery = await db
      .select({
        totalAdditionalCosts: sql<number>`COALESCE(SUM(${operationalCosts.amount}), 0)`,
      })
      .from(operationalCosts)
      .innerJoin(bookings, eq(bookings.id, operationalCosts.bookingId))
      .where(whereConditions);

    const totalAdditionalCosts = Number(additionalCostsQuery[0]?.totalAdditionalCosts || 0);

    // Calculate profits per requirement: Net Profit = Client Price - Hotel Cost
    const grossProfit = totalRevenue - totalHotelCosts;
    const netProfit = grossProfit; // Exclude operational costs per business definition
    const profitMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

    // Profit by city
    const profitByCityResult = await db
      .select({
        city: bookings.city,
        revenue: sql<number>`COALESCE(SUM(${bookingItems.unitPrice} * ${bookingItems.roomCount}), 0)`,
        hotelCosts: sql<number>`COALESCE(SUM(${bookingItems.hotelCostPrice} * ${bookingItems.roomCount}), 0)`,
      })
      .from(bookingItems)
      .innerJoin(bookings, eq(bookings.id, bookingItems.bookingId))
      .where(whereConditions)
      .groupBy(bookings.city)
      .orderBy(desc(sql`SUM(${bookingItems.unitPrice} * ${bookingItems.roomCount})`));

    // Get additional costs by city
    const additionalCostsByCity = await db
      .select({
        city: bookings.city,
        additionalCosts: sql<number>`COALESCE(SUM(${operationalCosts.amount}), 0)`,
      })
      .from(operationalCosts)
      .innerJoin(bookings, eq(bookings.id, operationalCosts.bookingId))
      .where(whereConditions)
      .groupBy(bookings.city);

    const additionalCostsMap = new Map(
      additionalCostsByCity.map(row => [row.city, Number(row.additionalCosts)])
    );

    const profitByCity = profitByCityResult.map(row => {
      const revenue = Number(row.revenue);
      const hotelCosts = Number(row.hotelCosts);
      const additionalCosts = additionalCostsMap.get(row.city) || 0;
      const grossProfit = revenue - hotelCosts;
      const netProfit = grossProfit - additionalCosts;

      return {
        city: row.city,
        grossProfit,
        netProfit,
        revenue,
        hotelCosts,
        additionalCosts,
      };
    });

    // Profit by period (monthly)
    const profitByPeriodResult = await db
      .select({
        period: sql<string>`TO_CHAR(${bookings.createdAt}, 'YYYY-MM')`,
        revenue: sql<number>`COALESCE(SUM(${bookingItems.unitPrice} * ${bookingItems.roomCount}), 0)`,
        hotelCosts: sql<number>`COALESCE(SUM(${bookingItems.hotelCostPrice} * ${bookingItems.roomCount}), 0)`,
      })
      .from(bookingItems)
      .innerJoin(bookings, eq(bookings.id, bookingItems.bookingId))
      .where(
        and(
          whereConditions,
          gte(bookings.createdAt, new Date(new Date().getFullYear(), 0, 1))
        )
      )
      .groupBy(sql`TO_CHAR(${bookings.createdAt}, 'YYYY-MM')`)
      .orderBy(asc(sql`TO_CHAR(${bookings.createdAt}, 'YYYY-MM')`));

    // Get additional costs by period
    const additionalCostsByPeriod = await db
      .select({
        period: sql<string>`TO_CHAR(${bookings.createdAt}, 'YYYY-MM')`,
        additionalCosts: sql<number>`COALESCE(SUM(${operationalCosts.amount}), 0)`,
      })
      .from(operationalCosts)
      .innerJoin(bookings, eq(bookings.id, operationalCosts.bookingId))
      .where(
        and(
          whereConditions,
          gte(bookings.createdAt, new Date(new Date().getFullYear(), 0, 1))
        )
      )
      .groupBy(sql`TO_CHAR(${bookings.createdAt}, 'YYYY-MM')`)
      .orderBy(asc(sql`TO_CHAR(${bookings.createdAt}, 'YYYY-MM')`));

    const additionalCostsByPeriodMap = new Map(
      additionalCostsByPeriod.map(row => [row.period, Number(row.additionalCosts)])
    );

    const profitByPeriod = profitByPeriodResult.map(row => {
      const revenue = Number(row.revenue);
      const hotelCosts = Number(row.hotelCosts);
      const additionalCosts = additionalCostsByPeriodMap.get(row.period) || 0;
      const grossProfit = revenue - hotelCosts;
      const netProfit = grossProfit - additionalCosts;

      return {
        period: row.period,
        grossProfit,
        netProfit,
        revenue,
        hotelCosts,
        additionalCosts,
      };
    });

    // Cost breakdown
    const costBreakdownResult = await db
      .select({
        costType: operationalCosts.costType,
        amount: sql<number>`COALESCE(SUM(${operationalCosts.amount}), 0)`,
      })
      .from(operationalCosts)
      .innerJoin(bookings, eq(bookings.id, operationalCosts.bookingId))
      .where(whereConditions)
      .groupBy(operationalCosts.costType)
      .orderBy(desc(sql`SUM(${operationalCosts.amount})`));

    const totalCosts = totalHotelCosts + totalAdditionalCosts;
    const costBreakdown = [
      {
        costType: 'Hotel Costs',
        amount: totalHotelCosts,
        percentage: totalCosts > 0 ? (totalHotelCosts / totalCosts) * 100 : 0,
      },
      ...costBreakdownResult.map(row => ({
        costType: row.costType,
        amount: Number(row.amount),
        percentage: totalCosts > 0 ? (Number(row.amount) / totalCosts) * 100 : 0,
      })),
    ];

    return {
      grossProfit,
      netProfit,
      profitMargin,
      totalRevenue,
      totalHotelCosts,
      totalAdditionalCosts,
      profitByPeriod,
      profitByCity,
      costBreakdown,
    };
  }

  /**
   * Get combined analytics data (revenue + profit)
   */
  async getAnalyticsData(filters: AnalyticsFilters = {}) {
    const whereConditions = this.buildWhereConditions(filters);
    const [revenueData, profitData] = await Promise.all([
      this.getRevenueData(filters),
      this.getProfitData(filters),
    ]);

    // Total confirmed bookings (consistent with revenue calculation)
    const totalBookingsWhere = (() => {
      const conds = [eq(bookings.bookingStatus, 'confirmed')];
      if (whereConditions) conds.unshift(whereConditions);
      return and(...conds);
    })();

    const totalBookingsResult = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(bookings)
      .where(totalBookingsWhere);

    const totalBookings = Number(totalBookingsResult[0]?.count || 0);

    return {
      revenue: revenueData,
      profit: profitData,
      summary: {
        totalRevenue: revenueData.totalRevenue,
        grossProfit: profitData.grossProfit,
        netProfit: profitData.netProfit,
        profitMargin: profitData.profitMargin,
        totalBookings,
      },
    };
  }

  /**
   * Build WHERE conditions based on filters
   */
  private buildWhereConditions(filters: AnalyticsFilters) {
    const conditions = [];

    if (filters.startDate) {
      conditions.push(gte(bookings.createdAt, filters.startDate));
    }

    if (filters.endDate) {
      conditions.push(lte(bookings.createdAt, filters.endDate));
    }

    if (filters.city) {
      conditions.push(sql`${bookings.city} = ${filters.city}`);
    }

    if (filters.status) {
      conditions.push(sql`${bookings.bookingStatus} = ${filters.status}`);
    } else {
      conditions.push(eq(bookings.bookingStatus, 'confirmed'));
    }

    return conditions.length > 0 ? and(...conditions) : undefined;
  }
}

export const analyticsService = new AnalyticsService();