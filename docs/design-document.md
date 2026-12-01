
# StockRoom Phase 1 - Design Document

## 1. Project Overview

StockRoom is an inventory management system for Greenkettle Pharmacy Group.

## 2. Database Schema

### Companies
Stores company information.
- id
- name
- created_at

### Sites
Stores warehouse and store details.
- id
- company_id
- name
- site_type

### Locations
Stores stock storage locations.
- id
- site_id
- name

### Staff
Stores employee information and roles.
- id
- company_id
- site_id
- name
- role

### Items
Stores medicine details.
- id
- company_id
- name
- generic_name
- schedule

### Movements
Stores all inventory movement records.
- id
- company_id
- site_id
- item_id
- batch_number
- expiry_date
- quantity
- movement_type
- reference_id
- created_at
- created_by

## 3. Company-Scoped Schema

Every business record must belong to the correct company.
Company ID must be used to separate and protect data between companies.

## 4. Immutable Movement Ledger

The movement ledger records every stock transaction.
Existing movement records must not be edited or deleted.
Corrections must be recorded as new adjustment movements.

## 5. Stock Tracking

Medicine stock must be tracked by batch number and expiry date.
FEFO (First Expiry, First Out) must be followed when issuing stock.

## 6. Company-Level Data Isolation

Each company will have a unique company_id to keep its data separate.

- All company-related tables will include company_id.
- Every database query must filter records using the authenticated user's company_id.
- Users can access only their own company's data.
- Foreign key constraints will ensure that related records belong to the same company.
- Backend authorization checks will prevent unauthorized access between companies.

## 7. Stock on Hand Calculation

Stock on hand will be calculated using the immutable movement ledger.

**Formula:**

Stock on Hand = Total Stock Received + Transfers In + Adjustments In - Total Stock Issued - Transfers Out - Adjustments Out.

- Stock will be calculated separately for each company, site, item and batch.
- Every stock movement will be recorded in the ledger.
- Existing movement records cannot be edited or deleted.

## 8. Stock Movement Types

All stock changes will be recorded as separate movement entries.

- RECEIVING – Stock received from suppliers.
- ISSUING – Stock issued or sold.
- TRANSFER OUT – Stock moved from one location.
- TRANSFER IN – Stock received at another location.
- ADJUSTMENT IN – Increase in stock due to approved corrections.
- ADJUSTMENT OUT – Decrease in stock due to approved corrections.

Each movement record will contain movement ID, company ID, item ID, batch number, quantity, movement type, reference ID, created date and created by.

All movement records will be append-only.

## 9. Medicine Item Details

The Items table will include the following additional fields:

- strength – Medicine strength (e.g., 500 mg).
- form – Tablet, capsule, syrup, injection, etc.
- pack_size – Number of units per pack.
- manufacturer – Medicine manufacturer.
- barcode – Medicine barcode.
- category – Medicine category.
- is_active – Active or inactive status.

Batch number, manufacturing date and expiry date will be maintained separately for each stock batch.
