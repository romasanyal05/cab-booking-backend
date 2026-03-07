const express = require("express");
const cors = require("cors");
require("dotenv").config();

const { createClient } = require("@supabase/supabase-js");

const app = express();

const Stripe = require("stripe");
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const nodemailer = require("nodemailer");

/* =========================
   Middleware
========================= */
app.use(cors({
  origin: "https://cab-booking-frontend-flax.vercel.app",
  methods:["GET", "POST", "PUT", "DELETE"],
  allowedHeaders:
  ["Content-Type", "Authorization"]
}));
app.options("*", cors());
app.use(express.json());
/* =========================
   Supabase Client
========================= */
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_KEY;

const supabase = createClient(supabaseUrl, supabaseServiceKey);

/* =========================
   Routes
========================= */

// Root
app.get("/", (req, res) => {
  res.send("Cab Booking Backend is running");
});

// Health
app.get("/health", (req, res) => {
  res.json({ status: "OK" });
});

/* =========================
   USERS API
========================= */

// 1️⃣ Create User
app.post("/api/users", async (req, res) => {
  const { name, email, phone, role } = req.body;

  if (!name || !email || !role) {
    return res.status(400).json({
      error: "name, email and role are required",
    });
  }

  try {
    const { data, error } = await supabase.from("users").insert([
      {
        name,
        email,
        phone,
        role,
      },
    ]);

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.status(201).json({
      message: "User created successfully",
      data,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* =========================
   RIDES API
========================= */

// Create Ride
app.post("/api/rides", async (req, res) => {
  const { user_id, pickup_location, drop_location } = req.body;
  console.log("USER_ID =>", user_id, typeof user_id);

  const { data, error } = await supabase.from("rides").insert([
    {
      user_id,
      pickup_location,
      drop_location,
      ride_status: "requested",
      created_at: new Date(),
    },
  ]);

  if (error) {
    console.log("SUPABASE INSERT ERROR 👉", error); // 👈 THIS LINE IS KEY
    return res.status(500).json({ error: error.message });
  }

  console.log("RIDE INSERTED ✅", data);
  res.status(201).json({ message: "Ride created", data });
});
// 2️⃣ Get All Users
app.get("/api/users", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("users")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update user profile (name, phone)
app.put("/api/users/:id", async (req, res) => {
  const { id } = req.params;
  const { name, phone } = req.body;

  if (!name && !phone) {
    return res.status(400).json({ error: "Nothing to update" });
  }

  const { data, error } = await supabase
    .from("users")
    .update({ name, phone })
    .eq("id", id)
    .select();

  if (error) return res.status(500).json({ error: error.message });

  res.json({ message: "Profile updated", data });
});

app.get("/api/rides", async (req, res) => {
  try {
    const status = req.query.status;

    let query = supabase.from("rides").select("*");

    if (status) {
      query = query.eq("ride_status", status);
    }

    const { data, error } = await query;

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// ACCEPT RIDE (Driver)
app.put("/api/rides/:id/accept", async (req, res) => {
  const { id } = req.params;
  const { driver_id } = req.body;   
  console.log("REQ BODY:", req.body);

  if (!driver_id) {
    return res.status(400).json({ error: "Driver ID is required" });
  }

  const { data, error } = await supabase
    .from("rides")
    .update({
      ride_status: "accepted",
      driver_id: driver_id   
    })
    .eq("id", id);

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  res.json({ message: "Ride accepted successfully", data });
});
// START RIDE (Driver)
app.put("/api/rides/:id/start", async (req, res) => {
  const { id } = req.params;

  const { data, error } = await supabase
    .from("rides")
    .update({ ride_status: "ongoing" })
    .eq("id", id)
    .select();

  if (error) {
    console.log("START ERROR:", error)
    return res.status(500).json({ error });
  }

  res.json({ message: "Ride started", data });
});

// COMPLETE RIDE (Driver)
app.put("/api/rides/:id/complete", async (req, res) => {
  const { id } = req.params;

  const { data, error } = await supabase
    .from("rides")
    .update({ ride_status: "completed" })
    .eq("id", id);

  if (error) {
    return res.status(500).json({ error });
  }

  res.json({ message: "Ride completed", data });
});

// NEW: Nearby rides for driver (Day 5 logic)
app.get("/api/driver/nearby-rides", async (req, res) => {
  const { city } = req.query;

  const { data, error } = await supabase
    .from("rides")
    .select("*")
    .eq("ride_status", "requested")
    .or(
      `pickup_location.ilike.%${city}%,drop_location.ilike.%${city}%`
    );

  if (error) {
    return res.status(500).json(error);
  }

  res.json(data || []);
});

// Driver Dashboard - ALL rides
app.get("/api/driver/rides", async (req, res) => {
  const { data, error } = await supabase
    .from("rides")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  res.json(data);
});
// PAYMENT INTENT
app.post("/api/create-payment-intent", async (req, res) => {
  try {
    const { amount } = req.body;

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amount * 100, // paise → cents
      currency: "inr",
    });

    res.json({
      clientSecret: paymentIntent.client_secret,
    });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/rides/:rideId/pay", async (req, res) => {
  try {
    const { rideId } = req.params;
    const { amount } = req.body;

    console.log("Processing payment for ride:", rideId);

    // 1️⃣ Insert into payments table
    const { error: paymentError } = await supabase
      .from("payments")
      .insert([
        {
          ride_id: rideId,
          amount: amount,
          payment_status: "success",
        },
      ]);

    if (paymentError) {
      console.log("Payment insert error:", paymentError);
      return res.status(500).json({ error: paymentError.message });
    }

    res.status(200).json({ message: "Payment recorded successfully" });

  } catch (err) {
    console.log("Server error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

app.get("/api/payments/:rideId", async (req, res) => {
  const { rideId } = req.params;

  const { data, error } = await supabase
    .from("payments")
    .select("*")
    .eq("ride_id", rideId)
    .order("created_at", { ascending: false })
    .limit(1);

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  if (!data || data.length === 0) {
    return res.status(404).json({ message: "Payment not found" });
  }

  res.json(data[0]);
});

app.post("/api/ratings", async (req, res) => {
  const { ride_id, driver_id, rating, review } = req.body;

  if (!ride_id || !driver_id || !rating) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  if (rating < 1 || rating > 5) {
    return res.status(400).json({ error: "Rating must be 1 to 5" });
  }

  const { data, error } = await supabase
    .from("ratings")
    .insert([
      {
        ride_id,
        driver_id,
        rating,
        review,
      },
    ]);

  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }

  res.status(201).json({ message: "Rating submitted", data });
});

app.get("/api/driver/:driverId/rating", async (req, res) => {
  const { driverId } = req.params;

  if (!driverId) {
    return res.status(400).json({ error: "Driver ID is required" });
  }

  const { data, error } = await supabase
    .from("ratings")
    .select("rating")
    .eq("driver_id", driverId);

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  if (!data || data.length === 0) {
    return res.json({ average: 0, total: 0 });
  }

  const total = data.length;
  const sum = data.reduce((acc, item) => acc + Number(item.rating), 0);
  const average = (sum / total).toFixed(1);

  res.json({ average, total });
});
app.post("/api/send-receipt", async (req, res) => {
  console.log("📩 send-receipt API hit");

  try {
    // 🔹 Get data from frontend
    let { rideId, amount } = req.body;

    // 🔹 Clean Ride ID (VERY IMPORTANT)
    rideId = String(rideId).trim();
    console.log("Clean RideId:", rideId);

    // 🔹 Get ride
    const { data: ride, error: rideError } = await supabase
      .from("rides")
      .select("user_id")
      .eq("id", rideId)
      .single();

    if (rideError || !ride) {
      console.error("Ride error:", rideError);
      return res.status(500).json({ error: "Ride not found" });
    }

    // 🔹 Clean User ID (VERY IMPORTANT)
    const cleanUserId = String(ride.user_id).trim();
    console.log("Clean UserId:", cleanUserId);

    // 🔹 Get user email
    const { data: user, error: userError } = await supabase
      .from("users")
      .select("email")
      .eq("id", cleanUserId)
      .single();

    if (userError || !user) {
      console.error("User error:", userError);
      return res.status(500).json({ error: "User not found" });
    }

    console.log("📧 Sending email to:", user.email);

    // 🔹 Create transporter
    const transporter = nodemailer.createTransport({
      host: "smtp-relay.brevo.com",
      port: 2525,
      secure: false,
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    });

    // 🔹 Send mail
    const info = await transporter.sendMail({
      from: `"Cab Booking" <romasanyal05@gmail.com>`,
      to: user.email,
      subject: "Ride Payment Receipt 🚖",
      html: `
        <h2>Payment Successful 🚖</h2>
        <p><strong>Ride ID:</strong> ${rideId}</p>
        <p><strong>Amount Paid:</strong> ₹${amount}</p>
        <p>Thank you for riding with us.</p>
      `,
    });

    console.log("✅ Email sent:", info.response);

    res.json({ message: "Receipt sent successfully" });

  } catch (err) {
    console.error("❌ FULL ERROR:", err);
    res.status(500).json({ error: err.message });
  }
});

/* =========================
   Server
========================= */
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});