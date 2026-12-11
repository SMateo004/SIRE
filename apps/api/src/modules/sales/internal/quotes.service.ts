import { Inject, Injectable } from '@nestjs/common';
import { priceQuote, quoteToSaleLines, renderQuoteHtml, SaleRuleError } from './domain/index.js';
import {
  auditContextOf,
  type QuoteRecord,
  SALES_CLOCK,
  SALES_UNIT_OF_WORK,
  type SalesActor,
  type SalesClock,
  type SalesUnitOfWork,
} from './ports.js';
import { type CompleteSaleOptions, type SaleDetail, SalesService } from './sales.service.js';

const quoteNotFound = () => new SaleRuleError('QUOTE_NOT_FOUND', 'La cotización no existe.');

// Cotizaciones (decisión 5): sin reservar stock, imprimibles y convertibles en venta.
@Injectable()
export class QuotesService {
  constructor(
    @Inject(SALES_UNIT_OF_WORK) private readonly uow: SalesUnitOfWork,
    @Inject(SALES_CLOCK) private readonly clock: SalesClock,
    private readonly sales: SalesService,
  ) {}

  create(
    actor: SalesActor,
    input: {
      lines: readonly { productId: string; quantity: number; discount?: string | undefined }[];
    },
  ): Promise<QuoteRecord> {
    return this.uow.run(auditContextOf(actor), async (ports) => {
      const org = actor.organizationId;
      const products = await ports.catalog.productsForSale(
        org,
        input.lines.map((l) => l.productId),
      );
      const lines = input.lines.map((line) => {
        const product = products.find((p) => p.id === line.productId);
        if (!product) {
          throw new SaleRuleError('PRODUCT_NOT_FOUND', 'Uno de los productos no existe.');
        }
        return { product, quantity: line.quantity, discount: line.discount ?? '0' };
      });
      // La cotización congela las tasas vigentes en su propio instante (ADR-015).
      const now = this.clock.now();
      const [settings, canDiscount] = await Promise.all([
        ports.settings.read(org, now),
        actor.can('venta.descuento'),
      ]);
      const priced = priceQuote({ lines, taxes: settings.taxes, canDiscount, now });
      const quote = await ports.quotes.insert({
        organizationId: org,
        branchId: actor.branchId,
        sellerUserId: actor.userId,
        createdAt: now,
        validUntil: priced.validUntil,
        ivaRate: priced.ivaRate,
        itRate: priced.itRate,
        totals: priced.totals,
        lines: priced.lines,
      });
      await ports.audit.record({
        action: 'quote.created',
        entityType: 'quote',
        entityId: quote.id,
        branchId: actor.branchId,
        after: { number: quote.number, total: quote.totals.total },
      });
      return quote;
    });
  }

  list(actor: SalesActor, page: { limit: number; beforeNumber?: number }): Promise<QuoteRecord[]> {
    return this.uow.run(auditContextOf(actor), (ports) =>
      ports.quotes.list(actor.organizationId, actor.branchId, page),
    );
  }

  get(actor: SalesActor, id: string): Promise<QuoteRecord> {
    return this.uow.run(auditContextOf(actor), async (ports) => {
      const quote = await ports.quotes.find(actor.organizationId, id);
      if (!quote || !(await actor.can('venta.crear', quote.branchId))) throw quoteNotFound();
      return quote;
    });
  }

  // Se convierte en la sucursal activa del vendedor, que es de donde sale el stock [SUPUESTO].
  convert(
    actor: SalesActor,
    id: string,
    options: Omit<CompleteSaleOptions, 'quoteId' | 'sellerUserId'>,
  ): Promise<SaleDetail> {
    return this.uow.run(auditContextOf(actor), async (ports) => {
      const org = actor.organizationId;
      const quote = await ports.quotes.find(org, id, { lock: true });
      if (!quote || !(await actor.can('venta.crear', quote.branchId))) throw quoteNotFound();
      const products = await ports.catalog.productsForSale(
        org,
        quote.lines.map((l) => l.productId),
      );
      const lines = quoteToSaleLines(quote, products, this.clock.now());
      const detail = await this.sales.complete(ports, actor, lines, {
        ...options,
        quoteId: quote.id,
        // La venta queda a nombre de quien armó la cotización; quien la convierte queda como
        // sesión y, si hace falta, como autorizador (PD-12).
        sellerUserId: quote.sellerUserId,
      });
      await ports.quotes.markConverted(org, quote.id, detail.sale.id);
      await ports.audit.record({
        action: 'quote.converted',
        entityType: 'quote',
        entityId: quote.id,
        branchId: actor.branchId,
        after: { saleId: detail.sale.id, saleNumber: detail.sale.number },
      });
      return detail;
    });
  }

  print(actor: SalesActor, id: string): Promise<string> {
    return this.uow.run(auditContextOf(actor), async (ports) => {
      const quote = await ports.quotes.find(actor.organizationId, id);
      if (!quote || !(await actor.can('venta.crear', quote.branchId))) throw quoteNotFound();
      const names = await ports.directory.namesForPrint(
        actor.organizationId,
        quote.branchId,
        quote.sellerUserId,
      );
      return renderQuoteHtml({
        organizationName: names.organizationName,
        branchName: names.branchName,
        sellerName: names.userName,
        number: quote.number,
        createdAt: quote.createdAt,
        validUntil: quote.validUntil,
        lines: quote.lines,
        totals: quote.totals,
        ivaRate: quote.ivaRate,
        itRate: quote.itRate,
      });
    });
  }
}
