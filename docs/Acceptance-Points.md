# StockRoom Phase 2 – Acceptance Points

**Client:** Greenkettle Pharmacy Group
**Project:** StockRoom – Release 2.0
**Document:** Acceptance Points
**Source:** Release 2.0 Requirements v1.0 and Release 1.0 BRD/client answers.

## 1. Orders

1. Orders must be created through the application or API with customer/site, items and quantities.
   Source: Release 2.0, Section 5.1 – N1.
2. Stock must be reserved when an order is placed and released when cancelled or not confirmed in time.
   Source: Section 5.1 – N2.
3. Orders can be changed before picking starts, and reservations must update accordingly.
   Source: Section 5.1 – N3.

## 2. Allocation Rules

4. Administrators can configure ordered rules to select the fulfilment site.
   Source: Section 5.2 – N4.
5. Allocation rules can be tested against past orders without changing live orders.
   Source: Section 5.2 – N5.

## 3. Picking and Dispatch

6. Pick lists must follow the order of the warehouse shelves.
   Source: Section 5.3 – N6.
7. Each picked item must be confirmed by barcode scan or item code entry.
   Source: Section 5.3 – N7.
8. Partial dispatch must be supported, with remaining quantities kept as backorders.
   Source: Section 5.3 – N8.

## 4. Returns and Reordering

9. Returned items must be restocked or written off as separate stock movements with reasons.
   Source: Section 5.4 – Release 2.0 Requirements.
10. Items at or below reorder level must show suggested reorder quantities using supplier lead time.
    Source: Section 5.4 – Release 2.0 Requirements.
11. Order status updates must notify the person who placed the order through a secure, single-order tracking link.
    Source: Section 5.4 – Release 2.0 Requirements.

## 5. Greenkettle-Specific Rules

12. Store requests must reserve warehouse stock by batch, earliest expiry first. The pick list must show the batch.
    Source: Section 5.5 – N12.
13. Schedule H items can be picked by anyone but received at the store only by a pharmacist.
    Source: Section 5.5 – N13.
14. Customer holds must be released automatically after 48 hours, or 24 hours for cold-chain items.
    Source: Section 5.5 – N14 and Business Rule 3.
15. The morning van list must include requests confirmed by 9 AM, grouped by store and loading order. The van leaves at 9:30 AM.
    Source: Section 5.5 – N15.
16. Recalled batches must not be reserved, picked or held.
    Source: Section 5.5 – N16.

## 6. Business Rules

- Requests not confirmed by the warehouse before 9 AM move to the next day's van.
- Store reservations remain until the carrying van is received.
- Earliest-expiry batches are used first; another batch can fulfil any remaining quantity.
- Stores cannot request items when they already have more than 30 days of stock.
- Returns within 7 days of receipt do not need a reason; later returns do.

**Source:** Release 2.0 Requirements, Section 7.

## 7. Release Acceptance Criteria

1. 100 simultaneous orders for an item with 10 available units must reserve exactly 10.
2. Sending the same API order twice must create only one order.
3. Worker interruption must not lose reserved-stock releases.
4. Load-test and security-scan reports must be attached to the release note.
5. Requests must use earliest-expiry batches, including multiple batches when required.
6. Batches within 60 days of expiry must never be reserved for stores.
7. Cold-chain customer holds must automatically release after 24 hours.
8. The client's walkthrough must pass.

**Source:** Release 2.0 Requirements, Section 8.

## Review Status

- [ ] All requirements checked against the original documents.
- [ ] Previous client answers from Release 1.0 BRD verified.
- [ ] Team lead review completed.
- [ ] Missing points confirmed as none.
