import {
  allocateExtraCosts,
  AMOUNT_DECIMALS,
  type ExtraCost,
  formatDecimal,
  MoneyDecimal,
  realUnitCosts,
  UNIT_COST_DECIMALS,
} from '@sisrep/shared';

// Costo unitario del alta guiada: el mismo prorrateo de las compras (packages/shared/costing.ts,
// ADR-004), con una sola línea. Costo unitario = compra + (flete + aduana + otros) ÷ cantidad, con
// 4 decimales mitad hacia arriba, como realUnitCosts en una compra de un ítem.

export interface SetupCostInput {
  /** Precio de compra unitario, hasta 4 decimales. */
  purchaseCost: string;
  /** Cantidad inicial, entera y mayor que 0. */
  quantity: string;
  /** Costos de ingreso del lote, en centavos (como compra_costo_adicional). */
  freight: string;
  customs: string;
  other: string;
}

export interface SetupCost {
  purchaseCost: string;
  quantity: string;
  extras: { freight: string; customs: string; other: string; total: string };
  /** Parte del costo unitario que viene del prorrateo: unitCost − purchaseCost. */
  allocatedPerUnit: string;
  unitCost: string;
}

export function setupUnitCost(input: SetupCostInput): SetupCost {
  const line = { quantity: input.quantity, unitCost: input.purchaseCost };
  const extras: ExtraCost[] = [input.freight, input.customs, input.other]
    .filter((amount) => !new MoneyDecimal(amount).isZero())
    // Con una sola línea, por valor y por unidad dan lo mismo: todo el importe va a esa línea.
    .map((amount) => ({ amount, method: 'BY_VALUE' }));
  const [allocated] = extras.length > 0 ? allocateExtraCosts([line], extras) : ['0'];
  const [unitCost] = realUnitCosts([line], [allocated!]);
  return {
    purchaseCost: formatDecimal(input.purchaseCost, UNIT_COST_DECIMALS),
    quantity: input.quantity,
    extras: {
      freight: formatDecimal(input.freight, AMOUNT_DECIMALS),
      customs: formatDecimal(input.customs, AMOUNT_DECIMALS),
      other: formatDecimal(input.other, AMOUNT_DECIMALS),
      total: formatDecimal(allocated!, AMOUNT_DECIMALS),
    },
    allocatedPerUnit: formatDecimal(
      new MoneyDecimal(unitCost!).minus(input.purchaseCost).toFixed(),
      UNIT_COST_DECIMALS,
    ),
    unitCost: unitCost!,
  };
}
