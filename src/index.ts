import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { PrismaClient } from "@prisma/client";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import * as dotenv from "dotenv";

// Load environment variables dari .env
dotenv.config();

const app = new Hono();

// Setup driver adapter untuk MySQL/MariaDB di Prisma 7
const dbUrl = new URL(process.env.DATABASE_URL!);
const adapter = new PrismaMariaDb({
  host: dbUrl.hostname,
  port: dbUrl.port ? parseInt(dbUrl.port) : 3306,
  user: dbUrl.username,
  password: dbUrl.password,
  database: dbUrl.pathname.replace(/^\//, ""),
});

const prisma = new PrismaClient({ adapter });

// ==========================================
// 1. VALIDASI SCHEMA MENGGUNAKAN ZOD
// ==========================================

const createTransactionSchema = z.object({
  customer: z.string().min(1, "Nama customer tidak boleh kosong"),
  number: z.string().min(5, "Nomor customer minimal 5 karakter"),
  name: z.string().min(1, "Nama produk tidak boleh kosong"),
  price: z.number().positive("Harga harus bernilai positif"),
  detail: z.string().min(1, "Detail produk wajib diisi"),
  notes: z.string().optional(),
  status: z.enum(["SUCCESS", "FAILED", "REFUND"]).default("SUCCESS"),
  waranty: z.string().min(1, "Garansi wajib diisi"),
});

// ==========================================
// 2. ROUTES / ENDPOINTS
// ==========================================

app.get("/", (c) => {
  return c.text("Hono API dengan Prisma & Zod Siap Running!");
});

// Endpoint untuk membuat Transaksi Baru (Sekaligus membuat Customer & Product secara atomic)
app.post("/transactions", zValidator("json", createTransactionSchema), async (c) => {
  const data = c.req.valid("json");

  try {
    const result = await prisma.$transaction(async (tx) => {
      // 1. Buat Customer Baru
      const newCustomer = await tx.customer.create({
        data: {
          name: data.customer,
          number: data.number,
        },
      });

      // 2. Buat Product Baru
      const newProduct = await tx.product.create({
        data: {
          name: data.name,
          price: data.price,
          detail: data.detail,
          notes: data.notes,
          status: data.status,
          waranty: data.waranty,
        },
      });

      // 3. Buat Transaction Baru
      const newTransaction = await tx.transaction.create({
        data: {
          customerId: newCustomer.id,
          productId: newProduct.id,
        },
        include: {
          customer: true,
          product: true,
        },
      });

      return newTransaction;
    });

    const formattedResponse = {
      id: result.id,
      customer: {
        name: result.customer.name,
        number: result.customer.number,
      },
      product: {
        name: result.product.name,
        price: result.product.price,
        status: result.product.status,
        warranty: result.product.waranty,
        detail: result.product.detail,
        notes: result.product.notes || "",
      },
      createdAt: result.createdAt,
      updatedAt: result.updatedAt,
    };

    return c.json({ success: true, data: formattedResponse }, 201);
  } catch (error) {
    console.error("Gagal membuat transaksi:", error);
    return c.json({ success: false, message: "Gagal memproses transaksi baru" }, 500);
  }
});

// Endpoint Ambil Semua Data Product
app.get("/products", async (c) => {
  const products = await prisma.product.findMany();
  return c.json(products);
});

// Endpoint Ambil Semua Data Transaksi (Dengan Pagination: limit dan page)
app.get("/transactions", async (c) => {
  const limitQuery = c.req.query("limit");
  const pageQuery = c.req.query("page");

  const limit = limitQuery ? parseInt(limitQuery, 10) : 10;
  const page = pageQuery ? parseInt(pageQuery, 10) : 1;

  if (isNaN(limit) || limit <= 0) {
    return c.json({ success: false, message: "Limit harus berupa angka positif" }, 400);
  }
  if (isNaN(page) || page <= 0) {
    return c.json({ success: false, message: "Page harus berupa angka positif" }, 400);
  }

  const skip = (page - 1) * limit;

  try {
    const [total, transactions] = await Promise.all([
      prisma.transaction.count(),
      prisma.transaction.findMany({
        skip,
        take: limit,
        include: {
          customer: true,
          product: true,
        },
        orderBy: {
          createdAt: "desc",
        },
      }),
    ]);

    const formattedTransactions = transactions.map((t) => ({
      id: t.id,
      customer: {
        name: t.customer.name,
        number: t.customer.number,
      },
      product: {
        name: t.product.name,
        price: t.product.price,
        status: t.product.status,
        warranty: t.product.waranty,
        detail: t.product.detail,
        notes: t.product.notes || "",
      },
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    }));

    return c.json({
      success: true,
      data: formattedTransactions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return c.json({ success: false, message: "Gagal mengambil data transaksi" }, 500);
  }
});

// Endpoint Ambil Detail Transaksi Berdasarkan ID
app.get("/transactions/:id", async (c) => {
  const id = c.req.param("id");

  try {
    const t = await prisma.transaction.findUnique({
      where: { id },
      include: {
        customer: true,
        product: true,
      },
    });

    if (!t) {
      return c.json({ success: false, message: "Transaksi tidak ditemukan" }, 404);
    }

    const formattedTransaction = {
      id: t.id,
      customer: {
        name: t.customer.name,
        number: t.customer.number,
      },
      product: {
        name: t.product.name,
        price: t.product.price,
        status: t.product.status,
        warranty: t.product.waranty,
        detail: t.product.detail,
        notes: t.product.notes || "",
      },
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };

    return c.json({
      success: true,
      data: formattedTransaction,
    });
  } catch (error) {
    return c.json({ success: false, message: "Gagal mengambil detail transaksi" }, 500);
  }
});

// Jalankan Server (Default port Hono Node adalah 3000)
const port = 3000;
console.log(`Server is running on port ${port}`);

serve({
  fetch: app.fetch,
  port,
});
// DATABASE_URL="mysql://root:@localhost:3306/backend-transaction"
