-- ==========================================
-- STUDelyx WALLET
-- MIGRATION 02: TRANSACTION ENUMS
-- ==========================================

-- Create transaction status enum.
CREATE TYPE "TransactionStatus" AS ENUM (
    'PENDING',
    'COMPLETED',
    'FAILED',
    'CANCELLED'
);

-- Create transfer request status enum.
CREATE TYPE "TransferRequestStatus" AS ENUM (
    'PENDING',
    'PAID',
    'EXPIRED',
    'CANCELLED'
);

-- Create notification type enum.
CREATE TYPE "NotificationType" AS ENUM (
    'EMAIL_VERIFICATION',
    'DEPOSIT',
    'WITHDRAWAL',
    'EXCHANGE',
    'TRANSFER_SENT',
    'TRANSFER_RECEIVED',
    'TRANSFER_REQUEST_CREATED',
    'TRANSFER_REQUEST_PAID',
    'SECURITY'
);

-- Extend existing transaction type enum.
ALTER TYPE "TransactionType" ADD VALUE 'DEPOSIT';
ALTER TYPE "TransactionType" ADD VALUE 'WITHDRAWAL';
ALTER TYPE "TransactionType" ADD VALUE 'BUY';
ALTER TYPE "TransactionType" ADD VALUE 'SELL';
ALTER TYPE "TransactionType" ADD VALUE 'SWAP';
ALTER TYPE "TransactionType" ADD VALUE 'TRANSFER';
