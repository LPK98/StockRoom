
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
