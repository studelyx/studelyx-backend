-- ==========================================
-- STUDelyx WALLET
-- MIGRATION 03: WALLET FEATURES AND INTEGRITY
-- ==========================================

-- ==========================================
-- EXCHANGE RATE
-- ==========================================

ALTER TABLE "ExchangeRate"
ADD COLUMN "referenceDate" TIMESTAMP(3) NOT NULL;

-- ==========================================
-- TRANSACTION
-- ==========================================

ALTER TABLE "Transaction"
ADD COLUMN "description" TEXT,
ADD COLUMN "rateDate" TIMESTAMP(3),
ADD COLUMN "rateProvider" TEXT,
ADD COLUMN "recipientWalletId" TEXT,
ADD COLUMN "status" "TransactionStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN "usedCachedRate" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "exchangeRate" DROP NOT NULL,
ALTER COLUMN "idempotencyKey" SET DATA TYPE VARCHAR(255);

-- ==========================================
-- USER
-- ==========================================

ALTER TABLE "User"
ADD COLUMN "address" TEXT,
ADD COLUMN "avatarUrl" TEXT,
ADD COLUMN "countryCode" VARCHAR(2) NOT NULL,
ADD COLUMN "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN "firstName" TEXT,
ADD COLUMN "institution" TEXT,
ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "isPhoneSearchable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "lastName" TEXT,
ADD COLUMN "nickname" TEXT,
ADD COLUMN "phoneNumber" VARCHAR(20) NOT NULL,
ADD COLUMN "publicId" TEXT NOT NULL,
ALTER COLUMN "passwordHash" DROP NOT NULL;

-- ==========================================
-- OAUTH ACCOUNTS
-- ==========================================

CREATE TABLE "OAuthAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OAuthAccount_pkey" PRIMARY KEY ("id")
);

-- ==========================================
-- EMAIL VERIFICATION TOKENS
-- ==========================================

CREATE TABLE "EmailVerificationToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailVerificationToken_pkey" PRIMARY KEY ("id")
);

-- ==========================================
-- TRANSFER REQUESTS
-- ==========================================

CREATE TABLE "TransferRequest" (
    "id" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "currencyCode" CHAR(3) NOT NULL,
    "amount" DECIMAL(20,8) NOT NULL,
    "requestTokenHash" TEXT NOT NULL,
    "status" "TransferRequestStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "transactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransferRequest_pkey" PRIMARY KEY ("id")
);

-- ==========================================
-- NOTIFICATIONS
-- ==========================================

CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "transactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- ==========================================
-- INDEXES
-- ==========================================

CREATE INDEX "OAuthAccount_userId_idx"
ON "OAuthAccount"("userId");

CREATE UNIQUE INDEX "OAuthAccount_provider_providerAccountId_key"
ON "OAuthAccount"("provider", "providerAccountId");

CREATE UNIQUE INDEX "EmailVerificationToken_tokenHash_key"
ON "EmailVerificationToken"("tokenHash");

CREATE INDEX "EmailVerificationToken_userId_idx"
ON "EmailVerificationToken"("userId");

CREATE INDEX "EmailVerificationToken_expiresAt_idx"
ON "EmailVerificationToken"("expiresAt");

CREATE UNIQUE INDEX "TransferRequest_requestTokenHash_key"
ON "TransferRequest"("requestTokenHash");

CREATE UNIQUE INDEX "TransferRequest_transactionId_key"
ON "TransferRequest"("transactionId");

CREATE INDEX "TransferRequest_requesterId_status_idx"
ON "TransferRequest"("requesterId", "status");

CREATE INDEX "TransferRequest_expiresAt_idx"
ON "TransferRequest"("expiresAt");

CREATE INDEX "Notification_userId_createdAt_idx"
ON "Notification"("userId", "createdAt");

CREATE INDEX "Notification_userId_readAt_idx"
ON "Notification"("userId", "readAt");

CREATE INDEX "ExchangeRate_referenceDate_idx"
ON "ExchangeRate"("referenceDate");

CREATE INDEX "Transaction_recipientWalletId_createdAt_idx"
ON "Transaction"("recipientWalletId", "createdAt");

CREATE INDEX "Transaction_type_status_idx"
ON "Transaction"("type", "status");

CREATE UNIQUE INDEX "User_nickname_key"
ON "User"("nickname");

CREATE UNIQUE INDEX "User_publicId_key"
ON "User"("publicId");

CREATE UNIQUE INDEX "User_phoneNumber_key"
ON "User"("phoneNumber");

CREATE INDEX "User_firstName_lastName_idx"
ON "User"("firstName", "lastName");

-- ==========================================
-- FOREIGN KEYS
-- ==========================================

ALTER TABLE "OAuthAccount"
ADD CONSTRAINT "OAuthAccount_userId_fkey"
FOREIGN KEY ("userId")
REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmailVerificationToken"
ADD CONSTRAINT "EmailVerificationToken_userId_fkey"
FOREIGN KEY ("userId")
REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Wallet"
DROP CONSTRAINT "Wallet_userId_fkey";

ALTER TABLE "Wallet"
ADD CONSTRAINT "Wallet_userId_fkey"
FOREIGN KEY ("userId")
REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Balance"
DROP CONSTRAINT "Balance_walletId_fkey";

ALTER TABLE "Balance"
ADD CONSTRAINT "Balance_walletId_fkey"
FOREIGN KEY ("walletId")
REFERENCES "Wallet"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Transaction"
DROP CONSTRAINT "Transaction_walletId_fkey";

ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_walletId_fkey"
FOREIGN KEY ("walletId")
REFERENCES "Wallet"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_recipientWalletId_fkey"
FOREIGN KEY ("recipientWalletId")
REFERENCES "Wallet"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TransferRequest"
ADD CONSTRAINT "TransferRequest_requesterId_fkey"
FOREIGN KEY ("requesterId")
REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TransferRequest"
ADD CONSTRAINT "TransferRequest_walletId_fkey"
FOREIGN KEY ("walletId")
REFERENCES "Wallet"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TransferRequest"
ADD CONSTRAINT "TransferRequest_currencyCode_fkey"
FOREIGN KEY ("currencyCode")
REFERENCES "Currency"("code")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TransferRequest"
ADD CONSTRAINT "TransferRequest_transactionId_fkey"
FOREIGN KEY ("transactionId")
REFERENCES "Transaction"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Notification"
ADD CONSTRAINT "Notification_userId_fkey"
FOREIGN KEY ("userId")
REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Notification"
ADD CONSTRAINT "Notification_transactionId_fkey"
FOREIGN KEY ("transactionId")
REFERENCES "Transaction"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- ==========================================
-- FINANCIAL INTEGRITY CONSTRAINTS
-- ==========================================

ALTER TABLE "Balance"
ADD CONSTRAINT "Balance_amount_nonnegative_check"
CHECK ("amount" >= 0);

ALTER TABLE "ExchangeRate"
ADD CONSTRAINT "ExchangeRate_rate_positive_check"
CHECK ("rate" > 0);

ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_sourceAmount_positive_check"
CHECK ("sourceAmount" > 0);

ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_destinationAmount_positive_check"
CHECK ("destinationAmount" > 0);

ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_exchangeRate_positive_check"
CHECK ("exchangeRate" IS NULL OR "exchangeRate" > 0);

ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_conversion_rate_required_check"
CHECK (
    "type" NOT IN ('EXCHANGE', 'BUY', 'SELL', 'SWAP')
    OR "exchangeRate" IS NOT NULL
);

ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_transfer_consistency_check"
CHECK (
    (
        "type" = 'TRANSFER'
        AND "recipientWalletId" IS NOT NULL
        AND "sourceCurrencyCode" = "destinationCurrencyCode"
        AND "sourceAmount" = "destinationAmount"
    )
    OR
    (
        "type" <> 'TRANSFER'
        AND "recipientWalletId" IS NULL
    )
);

ALTER TABLE "TransferRequest"
ADD CONSTRAINT "TransferRequest_amount_positive_check"
CHECK ("amount" > 0);
