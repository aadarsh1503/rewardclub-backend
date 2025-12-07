import express from "express";
import morgan from "morgan";
import cors from "cors"; // 1. Import cors
import { configDotenv } from "dotenv";
import adminRoutes from "./app/routers/admin.js"
import vendorRoutes from "./app/routers/vendor.js"
import memberRoutes from "./app/routers/member.js"
import path from "path";
import { fileURLToPath } from "url";
import { initExpiredTransactionCron } from "./app/services/cronService.js";

const app = express();
configDotenv();

app.use(morgan("dev"));

// 2. Add CORS Middleware here
const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174"
];

app.use(cors({
  origin: function (origin, callback) {
    // Allow requests with no origin (like Postman)
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error("Not allowed by CORS"));
    }
  },
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  credentials: true
}));


app.use(express.json());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// __dirname workaround
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Serve uploads
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Routes
app.use("/api/admin", adminRoutes);
app.use("/api/member", memberRoutes);
app.use("/api/vendor", vendorRoutes);

const port = process.env.PORT || 8005;
app.listen(port, () => {
  console.log(`Server is running at ${port}`);

  // Initialize cron jobs
  initExpiredTransactionCron();
});