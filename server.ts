import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

const ALLOWED_ACCOUNTS_HOSTS = new Set([
  "accounts.zoho.com",
  "accounts.zoho.in",
  "accounts.zoho.eu",
  "accounts.zoho.com.au",
  "accounts.zoho.jp",
  "accounts.zohocloud.ca",
  "accounts.zoho.sa",
]);

const ALLOWED_API_HOSTS = new Set([
  "www.zohoapis.com",
  "www.zohoapis.in",
  "www.zohoapis.eu",
  "www.zohoapis.com.au",
  "www.zohoapis.jp",
  "www.zohoapis.ca",
  "www.zohoapis.sa",
]);

const ALLOWED_CRM_MODULES = new Set(["Leads", "Contacts"]);
const ALLOWED_ATTACHMENT_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

interface RepresentativeOption {
  id: string;
  name: string;
  role: string;
  phone: string;
  source: "zohocrm" | "default";
}

interface ContactPayload {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
  address?: unknown;
  contactThroughId?: unknown;
  contactThroughName?: unknown;
  representativeName?: unknown;
}

interface StudentAttachmentInput {
  category?: unknown;
  fileName?: unknown;
  mimeType?: unknown;
  base64Data?: unknown;
}

interface StudentPayload {
  studentName?: unknown;
  studentDob?: unknown;
  studentGender?: unknown;
  studentAadhaar?: unknown;
  studentMobile?: unknown;
  sscMarks?: unknown;
  sscYear?: unknown;
  sscBoard?: unknown;
  currentCourse?: unknown;
  currentYearSem?: unknown;
  institutionName?: unknown;
  bonafideYears?: unknown;
  bankName?: unknown;
  bankBranch?: unknown;
  bankAccountNumber?: unknown;
  bankIfsc?: unknown;
  annualIncome?: unknown;
  incomeCertNo?: unknown;
  incomeCertIssued?: unknown;
  guardianName?: unknown;
  guardianMobile?: unknown;
  referenceId?: unknown;
  referenceName?: unknown;
  referenceNumber?: unknown;
  attachments?: unknown;
}

interface PatientPayload {
  patientName?: unknown;
  patientDob?: unknown;
  patientGender?: unknown;
  patientAadhaar?: unknown;
  patientMobile?: unknown;
  hospitalName?: unknown;
  diagnosis?: unknown;
  admissionDate?: unknown;
  dischargeDate?: unknown;
  doctorName?: unknown;
  treatmentCost?: unknown;
  bankName?: unknown;
  bankBranch?: unknown;
  bankAccountNumber?: unknown;
  bankIfsc?: unknown;
  annualIncome?: unknown;
  incomeCertNo?: unknown;
  incomeCertIssued?: unknown;
  guardianName?: unknown;
  guardianMobile?: unknown;
  referenceId?: unknown;
  referenceName?: unknown;
  referenceNumber?: unknown;
  attachments?: unknown;
}

const DEFAULT_REPRESENTATIVES: RepresentativeOption[] = [
  { id: "rep-chairman-office", name: "Chairman's Office — VRRV Vasudha Foundation", role: "Executive Desk", phone: "", source: "default" },
  { id: "rep-aashraya", name: "Aashraya Seva Representative", role: "Shelter & Care", phone: "", source: "default" },
  { id: "rep-aadarana", name: "Aadarana Seva Representative", role: "Elders & Support", phone: "", source: "default" },
  { id: "rep-aalayam", name: "Aalayam Seva Representative", role: "Community & Heritage", phone: "", source: "default" },
  { id: "rep-akshaya", name: "Akshaya Seva Representative", role: "Nutrition & Relief", phone: "", source: "default" },
  { id: "rep-aarogyam", name: "Aarogyam Seva Representative", role: "Medical & Patients", phone: "", source: "default" },
  { id: "rep-aksharam", name: "Aksharam Seva Representative", role: "Students & Education", phone: "", source: "default" },
];

let cachedAccessToken = "";
let cachedTokenExpiresAt = 0;

function getZohoConfig() {
  const clientId = (process.env.ZOHO_CLIENT_ID || "").trim();
  const clientSecret = (process.env.ZOHO_CLIENT_SECRET || "").trim();
  const refreshToken = (process.env.ZOHO_REFRESH_TOKEN || "").trim();
  const rawAccountsUrl = (process.env.ZOHO_ACCOUNTS_URL || "https://accounts.zoho.com").trim();
  const rawApiDomain = (process.env.ZOHO_API_DOMAIN || "https://www.zohoapis.com").trim();
  const rawModule = (process.env.ZOHO_CRM_MODULE || "Leads").trim();

  let accountsBase = "https://accounts.zoho.com";
  try {
    const u = new URL(rawAccountsUrl);
    if (u.protocol === "https:" && ALLOWED_ACCOUNTS_HOSTS.has(u.hostname)) {
      accountsBase = u.origin;
    }
  } catch {
    // Keep validated default
  }

  let apiDomain = "https://www.zohoapis.com";
  try {
    const u = new URL(rawApiDomain);
    if (u.protocol === "https:" && ALLOWED_API_HOSTS.has(u.hostname)) {
      apiDomain = u.origin;
    }
  } catch {
    // Keep validated default
  }

  const crmModule = ALLOWED_CRM_MODULES.has(rawModule) ? rawModule : "Leads";
  const configured = Boolean(clientId && clientSecret && refreshToken);

  return {
    configured,
    clientId,
    clientSecret,
    refreshToken,
    accountsBase,
    apiDomain,
    crmModule,
  };
}

async function getZohoAccessToken(): Promise<{ token: string; apiDomain: string; crmModule: string }> {
  const cfg = getZohoConfig();
  if (!cfg.configured) {
    throw new Error("Zoho CRM credentials are not configured.");
  }

  const now = Date.now();
  if (cachedAccessToken && now < cachedTokenExpiresAt - 60_000) {
    return { token: cachedAccessToken, apiDomain: cfg.apiDomain, crmModule: cfg.crmModule };
  }

  const body = new URLSearchParams({
    refresh_token: cfg.refreshToken,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: "refresh_token",
  });

  const response = await fetch(`${cfg.accountsBase}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  const data = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  };

  if (!response.ok || !data.access_token) {
    throw new Error(data.error || "Unable to authenticate with Zoho CRM.");
  }

  cachedAccessToken = data.access_token;
  cachedTokenExpiresAt = now + (Number(data.expires_in) || 3600) * 1000;

  return { token: cachedAccessToken, apiDomain: cfg.apiDomain, crmModule: cfg.crmModule };
}

function cleanString(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return { firstName: "", lastName: parts[0] || fullName };
  }
  const lastName = parts.pop() || fullName;
  return { firstName: parts.join(" "), lastName };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "64kb" }));

  app.get("/api/zoho/representatives", async (_req, res) => {
    const cfg = getZohoConfig();
    if (!cfg.configured) {
      res.json({
        configured: false,
        source: "default",
        representatives: DEFAULT_REPRESENTATIVES,
      });
      return;
    }

    try {
      const { token, apiDomain } = await getZohoAccessToken();
      const zohoRes = await fetch(`${apiDomain}/crm/v6/users?type=ActiveUsers`, {
        headers: {
          Authorization: `Zoho-oauthtoken ${token}`,
        },
      });

      if (!zohoRes.ok) {
        res.json({
          configured: true,
          source: "fallback",
          representatives: DEFAULT_REPRESENTATIVES,
          warning: "Could not load Zoho CRM user directory; using standard representatives.",
        });
        return;
      }

      const payload = (await zohoRes.json()) as {
        users?: Array<{
          id?: string;
          full_name?: string;
          name?: string;
          phone?: string;
          mobile?: string;
          role?: { name?: string };
          status?: string;
        }>;
      };

      const zohoReps: RepresentativeOption[] = (payload.users || [])
        .filter((u) => u && (u.full_name || u.name))
        .map((u) => ({
          id: String(u.id || ""),
          name: String(u.full_name || u.name || "").trim(),
          role: u.role?.name ? String(u.role.name) : "Zoho CRM Representative",
          phone: String(u.mobile || u.phone || "").trim(),
          source: "zohocrm" as const,
        }))
        .filter((u) => u.id && u.name);

      res.json({
        configured: true,
        source: zohoReps.length > 0 ? "zohocrm" : "default",
        representatives: zohoReps.length > 0 ? zohoReps : DEFAULT_REPRESENTATIVES,
      });
    } catch {
      res.json({
        configured: true,
        source: "fallback",
        representatives: DEFAULT_REPRESENTATIVES,
        warning: "Zoho CRM directory temporarily unavailable; using standard representatives.",
      });
    }
  });

  app.post("/api/zoho/contact", async (req, res) => {
    const body = (req.body || {}) as ContactPayload;
    const name = cleanString(body.name, 120);
    const phone = cleanString(body.phone, 40);
    const email = cleanString(body.email, 160);
    const address = cleanString(body.address, 500);
    const contactThroughId = cleanString(body.contactThroughId, 80);
    const contactThroughName = cleanString(body.contactThroughName, 160);
    const representativeName = cleanString(body.representativeName, 160);

    if (!name || !phone || !email || !address) {
      res.status(400).json({
        ok: false,
        message: "Please complete Name, Phone Number, Email ID, and Address.",
      });
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({
        ok: false,
        message: "Please enter a valid Email ID.",
      });
      return;
    }

    const cfg = getZohoConfig();
    if (!cfg.configured) {
      res.status(202).json({
        ok: true,
        syncedToZoho: false,
        configured: false,
        message:
          "Inquiry received. Add ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, and ZOHO_REFRESH_TOKEN in Secrets to sync submissions live to Zoho CRM.",
      });
      return;
    }

    try {
      const { token, apiDomain, crmModule } = await getZohoAccessToken();
      const { firstName, lastName } = splitFullName(name);

      const record: Record<string, unknown> = {
        Last_Name: lastName,
        Email: email,
        Phone: phone,
        Description: [
          contactThroughName ? `Contact Through: ${contactThroughName}` : "",
          representativeName ? `Representative Reference Name: ${representativeName}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };

      if (firstName) {
        record.First_Name = firstName;
      }

      if (crmModule === "Contacts") {
        record.Mailing_Street = address;
      } else {
        record.Street = address;
        record.Lead_Source = "Vasudha Foundation Website";
      }

      if (/^\d+$/.test(contactThroughId)) {
        record.Owner = { id: contactThroughId };
      }

      const zohoRes = await fetch(`${apiDomain}/crm/v6/${crmModule}`, {
        method: "POST",
        headers: {
          Authorization: `Zoho-oauthtoken ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ data: [record] }),
      });

      const zohoJson = (await zohoRes.json()) as {
        data?: Array<{
          code?: string;
          message?: string;
          details?: { id?: string };
        }>;
        message?: string;
      };

      const item = zohoJson.data?.[0];
      if (!zohoRes.ok || !item || item.code !== "SUCCESS") {
        res.status(502).json({
          ok: false,
          syncedToZoho: false,
          message: item?.message || zohoJson.message || "Zoho CRM rejected the submission.",
        });
        return;
      }

      res.status(201).json({
        ok: true,
        syncedToZoho: true,
        configured: true,
        recordId: item.details?.id || "",
        message: "Thank you. Your inquiry has been recorded in Zoho CRM.",
      });
    } catch {
      res.status(502).json({
        ok: false,
        syncedToZoho: false,
        message: "Unable to connect to Zoho CRM right now. Please try again shortly.",
      });
    }
  });

  app.post("/api/zoho/student", express.json({ limit: "25mb" }), async (req, res) => {
    const body = (req.body || {}) as StudentPayload;

    const studentName = cleanString(body.studentName, 120);
    const studentDob = cleanString(body.studentDob, 20);
    const studentGender = cleanString(body.studentGender, 30);
    const rawAadhaar = cleanString(body.studentAadhaar, 24).replace(/\s+/g, "");
    const studentMobile = cleanString(body.studentMobile, 30);

    const sscMarks = cleanString(body.sscMarks, 80);
    const sscYear = cleanString(body.sscYear, 10);
    const sscBoard = cleanString(body.sscBoard, 100);
    const currentCourse = cleanString(body.currentCourse, 120);
    const currentYearSem = cleanString(body.currentYearSem, 60);
    const institutionName = cleanString(body.institutionName, 180);
    const bonafideYears = cleanString(body.bonafideYears, 20);

    const bankName = cleanString(body.bankName, 120);
    const bankBranch = cleanString(body.bankBranch, 120);
    const bankAccountNumber = cleanString(body.bankAccountNumber, 40).replace(/\s+/g, "");
    const bankIfsc = cleanString(body.bankIfsc, 20).toUpperCase();

    const annualIncome = cleanString(body.annualIncome, 40);
    const incomeCertNo = cleanString(body.incomeCertNo, 80);
    const incomeCertIssued = cleanString(body.incomeCertIssued, 140);

    const guardianName = cleanString(body.guardianName, 120);
    const guardianMobile = cleanString(body.guardianMobile, 30);
    const referenceId = cleanString(body.referenceId, 80);
    const referenceName = cleanString(body.referenceName, 120);
    const referenceNumber = cleanString(body.referenceNumber, 30);

    if (
      !studentName ||
      !studentDob ||
      !studentGender ||
      !rawAadhaar ||
      !studentMobile ||
      !sscMarks ||
      !sscYear ||
      !sscBoard ||
      !currentCourse ||
      !currentYearSem ||
      !institutionName ||
      !bonafideYears ||
      !bankName ||
      !bankBranch ||
      !bankAccountNumber ||
      !bankIfsc ||
      !annualIncome ||
      !incomeCertNo ||
      !incomeCertIssued ||
      !guardianName ||
      !guardianMobile ||
      !referenceName ||
      !referenceNumber
    ) {
      res.status(400).json({
        ok: false,
        message: "Please complete all required Student Application fields across sections 1 to 5.",
      });
      return;
    }

    if (!/^\d{12}$/.test(rawAadhaar)) {
      res.status(400).json({
        ok: false,
        message: "Please enter a valid 12-digit Aadhaar Number.",
      });
      return;
    }

    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bankIfsc)) {
      res.status(400).json({
        ok: false,
        message: "Please enter a valid 11-character IFSC code (e.g., SBIN0001234).",
      });
      return;
    }

    const rawAttachments = Array.isArray(body.attachments) ? (body.attachments as StudentAttachmentInput[]) : [];
    if (rawAttachments.length > 10) {
      res.status(400).json({
        ok: false,
        message: "A maximum of 10 document files may be attached per application.",
      });
      return;
    }

    const validAttachments: Array<{ category: string; fileName: string; mimeType: string; buffer: Buffer }> = [];
    for (const item of rawAttachments) {
      const category = cleanString(item?.category, 60) || "Document";
      const rawName = cleanString(item?.fileName, 120);
      const mimeType = cleanString(item?.mimeType, 60).toLowerCase();
      const base64Data = typeof item?.base64Data === "string" ? item.base64Data.trim() : "";

      if (!rawName || !ALLOWED_ATTACHMENT_MIMES.has(mimeType) || !/^[A-Za-z0-9+/=]+$/.test(base64Data)) {
        res.status(400).json({
          ok: false,
          message: "Attachments must be PDF, JPG, PNG, or WEBP files.",
        });
        return;
      }

      const buffer = Buffer.from(base64Data, "base64");
      if (buffer.byteLength === 0 || buffer.byteLength > 5 * 1024 * 1024) {
        res.status(400).json({
          ok: false,
          message: `Attachment "${path.basename(rawName)}" exceeds the 5 MB file limit.`,
        });
        return;
      }

      const safeFileName = `${category.replace(/[^a-zA-Z0-9_-]+/g, "_")}_${path.basename(rawName).replace(/[^a-zA-Z0-9._-]+/g, "_")}`;
      validAttachments.push({ category, fileName: safeFileName, mimeType, buffer });
    }

    const cfg = getZohoConfig();
    if (!cfg.configured) {
      res.status(202).json({
        ok: true,
        syncedToZoho: false,
        configured: false,
        attachmentCount: validAttachments.length,
        message:
          `Student application received (${validAttachments.length} document${validAttachments.length === 1 ? "" : "s"} attached). Add ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, and ZOHO_REFRESH_TOKEN in Secrets to sync directly to Zoho CRM.`,
      });
      return;
    }

    try {
      const { token, apiDomain, crmModule } = await getZohoAccessToken();
      const { firstName, lastName } = splitFullName(studentName);

      const descriptionLines = [
        "=== 1. PERSONAL DETAILS ===",
        `Full Name: ${studentName}`,
        `Date of Birth: ${studentDob}`,
        `Gender: ${studentGender}`,
        `Aadhaar Number: ${rawAadhaar}`,
        `Mobile: ${studentMobile}`,
        "",
        "=== 2. ACADEMIC DETAILS (SSC & CURRENT) ===",
        `SSC Marks / Percentage / Grade: ${sscMarks}`,
        `Year of Passing SSC: ${sscYear}`,
        `Board: ${sscBoard}`,
        `Current Course / Class: ${currentCourse}`,
        `Year / Semester: ${currentYearSem}`,
        `College / School: ${institutionName}`,
        `Bonafide / Study Certificate Years: ${bonafideYears}`,
        "",
        "=== 3. BANK DETAILS (AADHAAR LINKED) ===",
        `Bank Name: ${bankName}`,
        `Branch: ${bankBranch}`,
        `Account Number: ${bankAccountNumber}`,
        `IFSC: ${bankIfsc}`,
        "",
        "=== 4. INCOME & OTHER CERTIFICATES ===",
        `Family Annual Income: ${annualIncome}`,
        `Income Certificate No: ${incomeCertNo}`,
        `Issued By / Date: ${incomeCertIssued}`,
        "",
        "=== 5. PARENT / GUARDIAN & REFERENCE ===",
        `Parent / Guardian Name: ${guardianName}`,
        `Parent / Guardian Mobile: ${guardianMobile}`,
        `Reference Representative Name: ${referenceName}`,
        `Reference Representative Number: ${referenceNumber}`,
      ];

      const record: Record<string, unknown> = {
        Last_Name: lastName,
        Phone: studentMobile,
        Description: descriptionLines.join("\n"),
      };
      if (firstName) {
        record.First_Name = firstName;
      }
      if (crmModule !== "Contacts") {
        record.Lead_Source = "Vasudha Foundation — Student Application";
      }
      if (/^\d+$/.test(referenceId)) {
        record.Owner = { id: referenceId };
      }

      const zohoRes = await fetch(`${apiDomain}/crm/v6/${crmModule}`, {
        method: "POST",
        headers: {
          Authorization: `Zoho-oauthtoken ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ data: [record] }),
      });

      const zohoJson = (await zohoRes.json()) as {
        data?: Array<{
          code?: string;
          message?: string;
          details?: { id?: string };
        }>;
        message?: string;
      };

      const item = zohoJson.data?.[0];
      const recordId = item?.details?.id || "";
      if (!zohoRes.ok || !item || item.code !== "SUCCESS" || !recordId) {
        res.status(502).json({
          ok: false,
          syncedToZoho: false,
          message: item?.message || zohoJson.message || "Zoho CRM rejected the student application.",
        });
        return;
      }

      let uploadedCount = 0;
      for (const att of validAttachments) {
        const formData = new FormData();
        formData.append("file", new Blob([new Uint8Array(att.buffer)], { type: att.mimeType }), att.fileName);
        const attRes = await fetch(`${apiDomain}/crm/v6/${crmModule}/${recordId}/Attachments`, {
          method: "POST",
          headers: {
            Authorization: `Zoho-oauthtoken ${token}`,
          },
          body: formData,
        });
        if (attRes.ok) {
          uploadedCount += 1;
        }
      }

      res.status(201).json({
        ok: true,
        syncedToZoho: true,
        configured: true,
        recordId,
        attachmentCount: uploadedCount,
        message: `Student application and ${uploadedCount} document${uploadedCount === 1 ? "" : "s"} submitted to Zoho CRM.`,
      });
    } catch {
      res.status(502).json({
        ok: false,
        syncedToZoho: false,
        message: "Unable to connect to Zoho CRM right now. Please try again shortly.",
      });
    }
  });

  app.post("/api/zoho/patient", express.json({ limit: "25mb" }), async (req, res) => {
    const body = (req.body || {}) as PatientPayload;

    const patientName = cleanString(body.patientName, 120);
    const patientDob = cleanString(body.patientDob, 20);
    const patientGender = cleanString(body.patientGender, 30);
    const rawAadhaar = cleanString(body.patientAadhaar, 24).replace(/\s+/g, "");
    const patientMobile = cleanString(body.patientMobile, 30);

    const hospitalName = cleanString(body.hospitalName, 180);
    const diagnosis = cleanString(body.diagnosis, 240);
    const admissionDate = cleanString(body.admissionDate, 20);
    const dischargeDate = cleanString(body.dischargeDate, 20);
    const doctorName = cleanString(body.doctorName, 120);
    const treatmentCost = cleanString(body.treatmentCost, 40);

    const bankName = cleanString(body.bankName, 120);
    const bankBranch = cleanString(body.bankBranch, 120);
    const bankAccountNumber = cleanString(body.bankAccountNumber, 40).replace(/\s+/g, "");
    const bankIfsc = cleanString(body.bankIfsc, 20).toUpperCase();

    const annualIncome = cleanString(body.annualIncome, 40);
    const incomeCertNo = cleanString(body.incomeCertNo, 80);
    const incomeCertIssued = cleanString(body.incomeCertIssued, 140);

    const guardianName = cleanString(body.guardianName, 120);
    const guardianMobile = cleanString(body.guardianMobile, 30);
    const referenceId = cleanString(body.referenceId, 80);
    const referenceName = cleanString(body.referenceName, 120);
    const referenceNumber = cleanString(body.referenceNumber, 30);

    if (
      !patientName ||
      !patientDob ||
      !patientGender ||
      !rawAadhaar ||
      !patientMobile ||
      !hospitalName ||
      !diagnosis ||
      !admissionDate ||
      !dischargeDate ||
      !doctorName ||
      !treatmentCost ||
      !bankName ||
      !bankBranch ||
      !bankAccountNumber ||
      !bankIfsc ||
      !annualIncome ||
      !incomeCertNo ||
      !incomeCertIssued ||
      !guardianName ||
      !guardianMobile ||
      !referenceName ||
      !referenceNumber
    ) {
      res.status(400).json({
        ok: false,
        message: "Please complete all required Patient Application fields across sections 1 to 5.",
      });
      return;
    }

    if (!/^\d{12}$/.test(rawAadhaar)) {
      res.status(400).json({
        ok: false,
        message: "Please enter a valid 12-digit Aadhaar Number.",
      });
      return;
    }

    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bankIfsc)) {
      res.status(400).json({
        ok: false,
        message: "Please enter a valid 11-character IFSC code (e.g., SBIN0001234).",
      });
      return;
    }

    const rawAttachments = Array.isArray(body.attachments) ? (body.attachments as StudentAttachmentInput[]) : [];
    if (rawAttachments.length > 10) {
      res.status(400).json({
        ok: false,
        message: "A maximum of 10 document files may be attached per application.",
      });
      return;
    }

    const validAttachments: Array<{ category: string; fileName: string; mimeType: string; buffer: Buffer }> = [];
    for (const item of rawAttachments) {
      const category = cleanString(item?.category, 60) || "Document";
      const rawName = cleanString(item?.fileName, 120);
      const mimeType = cleanString(item?.mimeType, 60).toLowerCase();
      const base64Data = typeof item?.base64Data === "string" ? item.base64Data.trim() : "";

      if (!rawName || !ALLOWED_ATTACHMENT_MIMES.has(mimeType) || !/^[A-Za-z0-9+/=]+$/.test(base64Data)) {
        res.status(400).json({
          ok: false,
          message: "Attachments must be PDF, JPG, PNG, or WEBP files.",
        });
        return;
      }

      const buffer = Buffer.from(base64Data, "base64");
      if (buffer.byteLength === 0 || buffer.byteLength > 5 * 1024 * 1024) {
        res.status(400).json({
          ok: false,
          message: `Attachment "${path.basename(rawName)}" exceeds the 5 MB file limit.`,
        });
        return;
      }

      const safeFileName = `${category.replace(/[^a-zA-Z0-9_-]+/g, "_")}_${path.basename(rawName).replace(/[^a-zA-Z0-9._-]+/g, "_")}`;
      validAttachments.push({ category, fileName: safeFileName, mimeType, buffer });
    }

    const cfg = getZohoConfig();
    if (!cfg.configured) {
      res.status(202).json({
        ok: true,
        syncedToZoho: false,
        configured: false,
        attachmentCount: validAttachments.length,
        message:
          `Patient application received (${validAttachments.length} document${validAttachments.length === 1 ? "" : "s"} attached). Add ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, and ZOHO_REFRESH_TOKEN in Secrets to sync directly to Zoho CRM.`,
      });
      return;
    }

    try {
      const { token, apiDomain, crmModule } = await getZohoAccessToken();
      const { firstName, lastName } = splitFullName(patientName);

      const descriptionLines = [
        "=== 1. PERSONAL DETAILS ===",
        `Full Name: ${patientName}`,
        `Date of Birth: ${patientDob}`,
        `Gender: ${patientGender}`,
        `Aadhaar Number: ${rawAadhaar}`,
        `Mobile: ${patientMobile}`,
        "",
        "=== 2. MEDICAL & TREATMENT DETAILS (DISCHARGE SUMMARY) ===",
        `Hospital Name: ${hospitalName}`,
        `Diagnosis / Condition: ${diagnosis}`,
        `Admission Date: ${admissionDate}`,
        `Discharge Date: ${dischargeDate}`,
        `Doctor / Specialist: ${doctorName}`,
        `Estimated / Total Treatment Cost: ${treatmentCost}`,
        "",
        "=== 3. BANK DETAILS (AADHAAR LINKED) ===",
        `Bank Name: ${bankName}`,
        `Branch: ${bankBranch}`,
        `Account Number: ${bankAccountNumber}`,
        `IFSC: ${bankIfsc}`,
        "",
        "=== 4. INCOME & OTHER CERTIFICATES ===",
        `Family Annual Income: ${annualIncome}`,
        `Income Certificate No: ${incomeCertNo}`,
        `Issued By / Date: ${incomeCertIssued}`,
        "",
        "=== 5. ATTENDER / GUARDIAN & REFERENCE ===",
        `Attender / Guardian Name: ${guardianName}`,
        `Attender / Guardian Mobile: ${guardianMobile}`,
        `Reference Representative Name: ${referenceName}`,
        `Reference Representative Number: ${referenceNumber}`,
      ];

      const record: Record<string, unknown> = {
        Last_Name: lastName,
        Phone: patientMobile,
        Description: descriptionLines.join("\n"),
      };
      if (firstName) {
        record.First_Name = firstName;
      }
      if (crmModule !== "Contacts") {
        record.Lead_Source = "Vasudha Foundation — Patient Application";
      }
      if (/^\d+$/.test(referenceId)) {
        record.Owner = { id: referenceId };
      }

      const zohoRes = await fetch(`${apiDomain}/crm/v6/${crmModule}`, {
        method: "POST",
        headers: {
          Authorization: `Zoho-oauthtoken ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ data: [record] }),
      });

      const zohoJson = (await zohoRes.json()) as {
        data?: Array<{
          code?: string;
          message?: string;
          details?: { id?: string };
        }>;
        message?: string;
      };

      const item = zohoJson.data?.[0];
      const recordId = item?.details?.id || "";
      if (!zohoRes.ok || !item || item.code !== "SUCCESS" || !recordId) {
        res.status(502).json({
          ok: false,
          syncedToZoho: false,
          message: item?.message || zohoJson.message || "Zoho CRM rejected the patient application.",
        });
        return;
      }

      let uploadedCount = 0;
      for (const att of validAttachments) {
        const formData = new FormData();
        formData.append("file", new Blob([new Uint8Array(att.buffer)], { type: att.mimeType }), att.fileName);
        const attRes = await fetch(`${apiDomain}/crm/v6/${crmModule}/${recordId}/Attachments`, {
          method: "POST",
          headers: {
            Authorization: `Zoho-oauthtoken ${token}`,
          },
          body: formData,
        });
        if (attRes.ok) {
          uploadedCount += 1;
        }
      }

      res.status(201).json({
        ok: true,
        syncedToZoho: true,
        configured: true,
        recordId,
        attachmentCount: uploadedCount,
        message: `Patient application and ${uploadedCount} document${uploadedCount === 1 ? "" : "s"} submitted to Zoho CRM.`,
      });
    } catch {
      res.status(502).json({
        ok: false,
        syncedToZoho: false,
        message: "Unable to connect to Zoho CRM right now. Please try again shortly.",
      });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexPath = path.join(distDir, "index.html");
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send("Not found");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
