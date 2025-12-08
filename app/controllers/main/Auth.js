import { executeQuery } from "../../utils/run_query.js";
import { verifyToken } from "../../utils/jwtHelper.js";
import { sendVerificationEmail } from '../../services/emailService.js';
import dotenv from 'dotenv';
import Jwt from "jsonwebtoken";
import { v4 as uuidv4 } from 'uuid'; // IMPORT UUID
dotenv.config();
import ImageKit from "imagekit";
/**
 * Helper to format DB errors safely
 */
function formatDbError(err) {
  if (!err) return "Unknown database error";
  return err.sqlMessage || err.message || String(err);
}

/**
 * Helper to promisify executeQuery so we can use async/await in login
 */
function execQueryAsync(query, data = []) {
  return new Promise((resolve, reject) => {
    executeQuery({
      query,
      data,
      callback: (err, results) => {
        if (err) return reject(err);
        return resolve(results);
      },
    });
  });
}

/* ==========================================================================================
   REGISTER
   - now inserts required NOT NULL columns (email_verification, phone_verification)
   - logs DB error messages clearly
   ========================================================================================== */
   const imagekit = new ImageKit({
    publicKey: process.env.IMAGEKIT_PUBLIC_KEY || "public_R5i99q7rZ9bvMUhrbL6IWLUNpGc=",
    privateKey: process.env.IMAGEKIT_PRIVATE_KEY || "private_vMd0dDcGSCJ3WVZ3hXwDKPyK6pw=",
    urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT || "https://ik.imagekit.io/vckkcrf8c",
  });
  
  export const register = async (req, res) => {
    try {
      console.log("REGISTER BODY:", req.body);
      
      // --- 1. DYNAMIC DATA MAPPING ---
      // The frontend sends different keys for Vendor vs Member. 
      // We map them to standard 'name' and 'phone' variables here.
  
      // Check if it's vendor data or member data
      const nameToStore = req.body.vendor_name 
          ? req.body.vendor_name 
          : `${req.body.first_name || ''} ${req.body.last_name || ''}`.trim();
  
      const phoneToStore = req.body.vendor_phone || req.body.primary_phone || req.body.phone;
      
      // Destructure common fields
      const {
        email,
        company_name,
        company_reg_number,
        country,
        state,
        city,
        address,
        properties,
        user_type,
        password // Optional, defaults to 123456 below
      } = req.body;
  
      const finalPassword = password || "123456";
      const typeToStore = user_type || 2; // Default to 2 (Member) if missing
  
      // --- 2. VALIDATION ---
      if (!nameToStore || !phoneToStore || !email) {
        console.log("Validation Failed:", { nameToStore, phoneToStore, email });
        return res.status(400).json({
          error: [{ message: "Input data missing (Name, Phone, or Email)" }],
          result: {},
        });
      }
  
      // --- 3. CHECK IF USER EXISTS ---
      const queryCheck = "SELECT * FROM users WHERE phone = ?";
      executeQuery({
        query: queryCheck,
        data: [phoneToStore],
        callback: async (err, existingUser) => {
          if (err) {
              console.error(err);
              return res.status(500).json({ error: [{ message: "Database Error" }] });
          }
          
          if (existingUser?.length > 0) {
            return res.status(400).json({
              error: [{ message: "This user already exists" }],
              result: {},
            });
          }
  
          // --- 4. IMAGE UPLOAD (If file exists) ---
          let attachmentUrl = null;
          if (req.file) {
            try {
              console.log("Uploading to ImageKit...");
              const uploadResponse = await imagekit.upload({
                file: req.file.buffer,
                fileName: `user_${Date.now()}_${req.file.originalname}`,
              });
              attachmentUrl = uploadResponse.url;
              console.log("Upload Success:", attachmentUrl);
            } catch (uploadError) {
              console.error("ImageKit Error:", uploadError);
              // We continue registration even if image fails, or you can return error here
            }
          }
  
          // --- 5. INSERT USER ---
          const insertQuery = `
            INSERT INTO users (
              name, phone, password, email, user_type, status, 
              company_name, company_reg_number, country, state, city, address, attachment_url,
              email_verification, phone_verification
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `;
  
          const values = [
            nameToStore,      // name
            phoneToStore,     // phone
            finalPassword,    // password
            email,            // email
            typeToStore,      // user_type
            1,                // status
            company_name || null,
            company_reg_number || null,
            country || null,
            state || null,
            city || null,
            address || null,
            attachmentUrl,
            0, 0
          ];
  
          executeQuery({
            query: insertQuery,
            data: values,
            callback: (err, result) => {
              if (err) {
                  console.error("Insert Error:", err);
                  return res.status(500).json({ error: [{ message: "Registration failed" }] });
              }
  
              const newUserId = result.insertId;
  
              // --- 6. INSERT PROPERTIES (For Vendors) ---
              // Only runs if 'properties' is sent and is a valid JSON string
              let propertiesList = [];
              if (properties) {
                  try {
                      propertiesList = JSON.parse(properties);
                  } catch (e) {
                      console.error("JSON Parse Error:", e);
                  }
              }
  
              if (propertiesList.length > 0) {
                const propQuery = `
                  INSERT INTO vendor_properties (user_id, category, property_name, amount, status, point_a, point_b)
                  VALUES ?
                `;
                
                const propValues = propertiesList.map(p => [
                  newUserId, p.category, p.name, p.amount, p.status, p.point_a, p.point_b
                ]);
  
                executeQuery({
                  query: propQuery,
                  data: [propValues],
                  callback: (err, propResult) => {
                    if (err) console.error("Property Insert Error:", err);
                    
                    return res.status(200).json({
                      error: [],
                      result: {
                        message: "Vendor registered successfully",
                        status: 1,
                        data: { id: newUserId, name: nameToStore, email }
                      },
                    });
                  },
                });
              } else {
                // No properties to add, return success immediately
                return res.status(200).json({
                  error: [],
                  result: {
                    message: "User registered successfully",
                    status: 1,
                    data: { id: newUserId, name: nameToStore, email }
                  },
                });
              }
            },
          });
        },
      });
    } catch (error) {
      console.error("REGISTER EXCEPTION:", error);
      return res.status(500).json({
        error: [{ message: "Internal server error" }],
        result: {},
      });
    }
  };
  // Helper to clean up code
  const sendError = (res, err) => {
    console.error("SQL ERROR:", err);
    return res.status(500).json({ error: [{ message: "Database error" }], result: {} });
  };
  
  const sendSuccess = (res, id) => {
    return res.status(200).json({
      error: [],
      result: { message: "Vendor registered successfully", status: 1, userId: id }
    });
  };

/* ==========================================================================================
   LOGIN (rewritten to async/await for correctness & to avoid nested callback syntax errors)
   - preserves original logic:
     * verify credentials
     * check status
     * check email verification
     * generate token based on user_type
     * ensure card exists (create default if not)
     * if member (user_type === 2) attempt welcome-points transaction (DR/CR)
   ========================================================================================== */
/* ==========================================================================================
   NEW API: EXCHANGE CODE FOR TOKEN (SECURE FINAL VERSION)
   ========================================================================================== */
   export const exchangeToken = async (req, res) => {
    try {
      const { code } = req.body;
      if (!code) return res.status(400).json({ error: [{ message: "Code missing" }] });
  
   
      const query = "SELECT * FROM auth_codes WHERE code = ? AND created_at > (NOW() - INTERVAL 60 SECOND)";
      const results = await execQueryAsync(query, [code]);
  
      if (!results || results.length === 0) {
        
        return res.status(400).json({ error: [{ message: "Invalid or Expired Link" }] });
      }
  
      const authData = results[0];
  

      await execQueryAsync("DELETE FROM auth_codes WHERE code = ?", [code]);
  
      // 3. Get User Details
      const userQuery = "SELECT * FROM users WHERE id = ?";
      const userResults = await execQueryAsync(userQuery, [authData.user_id]);
      const userRow = userResults[0];
  
      if (!userRow) return res.status(404).json({ error: [{ message: "User not found" }] });
  
      // 4. Generate Token
      let token;
      switch (userRow.user_type) {
          case 1: token = Jwt.sign({ user_id: userRow.id, user_type: userRow.user_type }, process.env.ADMIN_SECRET_KEY, { expiresIn: "30h" }); break;
          case 2: token = Jwt.sign({ user_id: userRow.id, user_type: userRow.user_type }, process.env.MEMBER_SECRET_KEY, { expiresIn: "30h" }); break;
          case 3: token = Jwt.sign({ user_id: userRow.id, user_type: userRow.user_type }, process.env.VENDOR_SECRET_KEY, { expiresIn: "30h" }); break;
          default: token = Jwt.sign({ user_id: userRow.id, user_type: userRow.user_type }, process.env.ADMIN_SECRET_KEY, { expiresIn: "30h" });
      }
  
      // 5. Send Token
      return res.status(200).json({
        result: {
          token: token,
          data: userRow
        }
      });
  
    } catch (error) {
      console.error("EXCHANGE ERROR:", error);
      return res.status(500).json({ error: [{ message: "Server Error" }] });
    }
  };
  
  
  /* ==========================================================================================
     LOGIN (Modified to Return AUTH CODE instead of Token)
     ========================================================================================== */
/* ==========================================================================================
   LOGIN (Full Logic: Auth -> Status -> Email Verif -> Cards/Points -> SSO Code)
   ========================================================================================== */
   export const login = async (req, res) => {
    try {
      const { password, email } = req.body;
      if (!password || !email) {
        return res.status(400).json({ error: [{ message: "Input data missing" }], result: {} });
      }
  
      // 1) Check credentials
      const qCheck = "SELECT * FROM users WHERE email = ? AND password = ?";
      const userDataAvailable = await execQueryAsync(qCheck, [email, password]);
  
      if (!userDataAvailable || !userDataAvailable[0]) {
        return res.status(404).json({ error: [{ message: "Invalid email or password" }], result: {} });
      }
  
      const userRow = userDataAvailable[0];
  
      // 2) Check Status
      if (userRow.status !== 1) {
        return res.status(404).json({ error: [{ message: "The user access denied the system" }], result: {} });
      }
  
      // 3) Check Email Verification
      if (userRow.email_verification === 0) {
        console.log("User unverified. Sending verification email.");
        
        const token = Jwt.sign({ user_id: userRow.id, user_type: userRow.user_type }, process.env.EMAIL_SECRET_KEY, { expiresIn: "24h" });
        const verificationLink = `${process.env.WEB_BASE_URL}verify-email?exp=${token}`;
        
        try {
          await sendVerificationEmail(email, verificationLink);
          return res.status(403).json({ error: [{ message: "Account not verified. Verification link sent." }], result: {} });
        } catch (emailErr) {
          console.error("Email send fail:", emailErr);
          return res.status(500).json({ error: [{ message: "Email sending failed." }], result: {} });
        }
      }
  
      const user_id = userRow.id;
      const user_type = userRow.user_type;
  
      // ------------------------------------------------------------------
      // 4) Card & Welcome Points Logic
      // ------------------------------------------------------------------
      if ([1, 2, 3].includes(user_type)) {
        
        // A. Check if user already has a card
        const qCards = "SELECT * FROM cards WHERE user_id = ?";
        const userCardData = await execQueryAsync(qCards, [user_id]);
  
        // If NO card exists, create one
        if (!userCardData || !userCardData[0]) {
          
          // Get Default Card Type
          const qDefaultCardType = "SELECT * FROM card_type WHERE default_card = ?";
          const cardTypeData = await execQueryAsync(qDefaultCardType, [1]);
  
          if (cardTypeData && cardTypeData[0]) {
            const card_type_id = cardTypeData[0].card_type_id;
            const card_no = generateCardNumber(); // Ensure this helper function is defined in your file
  
            // Insert Card
            const qInsertCard = "INSERT INTO cards (user_id, user_type, card_type_id, card_no) VALUES (?, ?, ?, ?)";
            await execQueryAsync(qInsertCard, [user_id, user_type, card_type_id, card_no]);
  
            // Get the newly created card details
            const qGetCards = "SELECT * FROM cards WHERE user_id = ? ORDER BY card_id DESC LIMIT 1";
            const allCardData = await execQueryAsync(qGetCards, [user_id]);
            const card = allCardData[0];
  
            // B. Welcome Points Logic (Only for Members: user_type 2)
            if (user_type === 2 && card) {
              const currentDate = new Date();
              const expiryDate = new Date(currentDate.getTime() + (30 * 24 * 60 * 60 * 1000));
              const formattedExpiryDate = expiryDate.toISOString().split("T")[0];
  
              // Check Admin Balance
              const balanceQuery = "SELECT COALESCE(SUM(transaction_cr), 0) - COALESCE(SUM(transaction_dr), 0) AS user_balance FROM transaction WHERE user_id = ?";
              const balanceData = await execQueryAsync(balanceQuery, [process.env.ADMIN_ID_DEFAULT]);
              const currentBalance = parseFloat(balanceData[0]?.user_balance || 0);
              const requiredPoints = parseFloat(cardTypeData[0].card_type_w_point || 0);
  
              if (currentBalance >= requiredPoints) {
                // 1. Debit Admin
                const qInsertDR = "INSERT INTO transaction (transaction_type, transaction_cr, transaction_dr, transaction_title, user_id, from_id, to_id, card_id, card_no) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)";
                await execQueryAsync(qInsertDR, [
                  2, 0, requiredPoints, "Welcome Points", 
                  process.env.ADMIN_ID_DEFAULT, process.env.ADMIN_ID_DEFAULT, user_id, 
                  card.card_id, card.card_no
                ]);
  
                // 2. Credit User
                const qInsertCR = "INSERT INTO transaction (transaction_type, transaction_cr, transaction_dr, transaction_title, user_id, from_id, to_id, card_id, card_no, expire_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
                await execQueryAsync(qInsertCR, [
                  1, requiredPoints, 0, "Welcome Points", 
                  user_id, process.env.ADMIN_ID_DEFAULT, user_id, 
                  card.card_id, card.card_no, formattedExpiryDate
                ]);
              } else {
                console.log("Skipping Welcome Points: Insufficient Admin Balance");
              }
            }
          }
        }
      }
  
      // =======================================================
      // 5) SECURE SSO: GENERATE AUTH CODE (INSTEAD OF TOKEN)
      // =======================================================
      
      const authCode = uuidv4(); // Generates Random UUID
  
      // Save to DB (Valid for short time)
      const insertCodeQ = "INSERT INTO auth_codes (code, user_id, user_type) VALUES (?, ?, ?)";
      await execQueryAsync(insertCodeQ, [authCode, user_id, user_type]);
  
      // Return CODE to Frontend
      return res.status(200).json({
        error: [],
        result: {
          message: "Login successful. Redirecting...",
          authCode: authCode,      // Codebase 1 puts this in window.name
          user_type: userRow.user_type 
        },
      });
  
    } catch (error) {
      console.error("LOGIN EXCEPTION:", error);
      return res.status(500).json({ error: [{ message: "Internal server error" }], result: {} });
    }
  };
  

/* ==========================================================================================
   sendEmailVerification
   ========================================================================================== */
export const sendEmailVerification = async (req, res) => {
  console.log("EMAIL USER ENV:", process.env.EMAIL_USER);
  try {
    const { email, user_id, user_type } = req.body;
    if (!email || !user_id || !user_type) {
      return res.status(400).json({ error: [{ message: "Input data missing" }], result: {} });
    }

    const token = Jwt.sign({ user_id: user_id, user_type: user_type }, process.env.EMAIL_SECRET_KEY, { expiresIn: "24h" });
    const verificationLink = `${process.env.WEB_BASE_URL}verify-email?exp=${token}`;

    await sendVerificationEmail(email, verificationLink);

    const result = { message: "Verification email sent", status: 1 };
    return res.status(200).json({ error: [], result });
  } catch (error) {
    console.error('Email error:', error && error.message ? error.message : error);
    return res.status(500).json({ error: [{ message: "Email sending failed" }], result: {} });
  }
};

/* ==========================================================================================
   emailVerification
   ========================================================================================== */
export const emailVerification = async (req, res) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(400).json({ error: [{ message: "Token missing or invalid" }], result: {} });
    }
    const token = authHeader.split(" ")[1];
    const decoded = await verifyToken(token, process.env.EMAIL_SECRET_KEY);
    console.log("Decoded JWT:", decoded);

    // use logical OR (||) not bitwise
    if (!decoded.user_id || !decoded.user_type) {
      return res.status(400).json({ error: [{ message: "TYPE and ID and TOKEN are required" }], result: {} });
    }

    const query = "SELECT * FROM users WHERE id = ? AND user_type = ?";
    executeQuery({
      query,
      data: [decoded.user_id, decoded.user_type],
      callback: (err, userData) => {
        if (err) {
          console.error("SQL ERROR (EMAIL VERIF CHECK USER):", formatDbError(err));
          return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
        }

        if (!userData[0]) {
          return res.status(400).json({ error: [{ message: "this user not exists" }], result: {} });
        }

        const queryUpdate = "UPDATE users SET email_verification = 1 WHERE id = ? AND user_type = ?";
        executeQuery({
          query: queryUpdate,
          data: [decoded.user_id, decoded.user_type],
          callback: (err, updated) => {
            if (err) {
              console.error("SQL ERROR (EMAIL VERIF UPDATE):", formatDbError(err));
              return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
            }

            const result = { message: "Email verified successfully", status: 1 };
            return res.status(200).json({ error: [], result });
          }
        });
      }
    });
  } catch (error) {
    console.error("Email verification error:", error && error.message ? error.message : error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/* ==========================================================================================
   Card number generator
   ========================================================================================== */
function generateCardNumber() {
  const prefixes = ['4', '5'];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];

  let cardNumber = prefix;
  for (let i = 1; i < 16; i++) {
    cardNumber += Math.floor(Math.random() * 10);
  }
  return cardNumber;
}

/* ==========================================================================================
   addCard (kept your logic but improved error handling)
   ========================================================================================== */
export const addCard = (req, res) => {
  try {
    const user_id = req.user?.id;
    const user_type = req.user?.user_type;

    if (!user_id) {
      return res.status(400).json({ error: [{ message: "Input data missing" }], result: {} });
    }

    const qSelectCard = "SELECT * FROM cards WHERE user_id = ?";
    executeQuery({
      query: qSelectCard,
      data: [user_id],
      callback: (err, userCardData) => {
        if (err) {
          console.error("SQL ERROR (SELECT CARDS):", formatDbError(err));
          return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
        }

        if (userCardData[0]) {
          // already exists - return success
          return res.status(200).json({ error: [], result: { message: "Card already exists", status: 1 } });
        }

        const qCardType = "SELECT * FROM card_type WHERE default_card = ?";
        executeQuery({
          query: qCardType,
          data: [1],
          callback: (err, cardTypeData) => {
            if (err) {
              console.error("SQL ERROR (SELECT CARD TYPE):", formatDbError(err));
              return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
            }

            if (!cardTypeData[0]) {
              return res.status(404).json({ error: [{ message: "No default card type found" }], result: {} });
            }

            const card_type_id = cardTypeData[0].card_type_id;
            const card_no = generateCardNumber();

            const qInsertCard = "INSERT INTO cards (user_id, user_type, card_type_id, card_no) VALUES (?, ?, ?, ?)";
            executeQuery({
              query: qInsertCard,
              data: [user_id, user_type, card_type_id, card_no],
              callback: (err, cardData) => {
                if (err) {
                  console.error("SQL ERROR (INSERT CARD):", formatDbError(err));
                  return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
                }

                const qGetCards = "SELECT * FROM cards WHERE user_id = ?";
                executeQuery({
                  query: qGetCards,
                  data: [user_id],
                  callback: (err, allCardData) => {
                    if (err) {
                      console.error("SQL ERROR (GET CARDS AFTER INSERT):", formatDbError(err));
                      return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
                    }

                    if (!allCardData[0]) {
                      return res.status(404).json({ error: [{ message: "Card not found after insert" }], result: {} });
                    }

                    const currentDate = new Date();
                    const expiryDate = new Date(currentDate.getTime() + (30 * 24 * 60 * 60 * 1000));
                    const formattedExpiryDate = expiryDate.toISOString().split('T')[0];

                    const qInsertTx = "INSERT INTO transaction (transaction_type, transaction_cr, transaction_title, user_id, card_id, card_no, expire_on) VALUES (?, ?, ?, ?, ?, ?, ?)";
                    executeQuery({
                      query: qInsertTx,
                      data: [0, cardTypeData[0].card_type_w_point, "Welcome", user_id, allCardData[0].card_id, allCardData[0].card_no, formattedExpiryDate],
                      callback: (err, trData) => {
                        if (err) {
                          console.error("SQL ERROR (INSERT TRANSACTION):", formatDbError(err));
                          return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
                        }

                        const result = { message: "add transaction successful", status: 1 };
                        return res.status(200).json({ error: [], result });
                      }
                    });
                  }
                });
              }
            });
          }
        });
      }
    });
  } catch (error) {
    console.error("ADD CARD EXCEPTION:", error && error.message ? error.message : error);
    return res.status(500).json({ error: [{ message: "Internal server error" }], result: {} });
  }
};

/* ==========================================================================================
   sendEmailResetPassword
   ========================================================================================== */
/* ==========================================================================================
   sendEmailResetPassword (UPDATED)
   ========================================================================================== */
export const sendEmailResetPassword = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: [{ message: "Input data missing" }], result: {} });

    const query = "SELECT * FROM users WHERE email = ?";
    executeQuery({
      query,
      data: [email],
      callback: async (err, userData) => {
        if (err) {
          console.error("DB Error:", formatDbError(err));
          return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
        }

        if (!userData[0]) {
          return res.status(400).json({ error: [{ message: "This user does not exist" }], result: {} });
        }

        const user = userData[0];
        const user_id = user.id;
        const user_type = user.user_type;

        // ---------------------------------------------------------
        // LOGIC CHANGE: Check if email is verified
        // ---------------------------------------------------------
        if (user.email_verification === 0) {
            console.log("User requested reset, but is unverified. Sending verification email instead.");
            
            // 1. Generate Verification Token
            const token = Jwt.sign({ user_id: user_id, user_type: user_type }, process.env.EMAIL_SECRET_KEY, { expiresIn: "24h" });
            const verificationLink = `${process.env.WEB_BASE_URL}verify-email?exp=${token}`;

            // 2. Send Verification Email
            try {
                await sendVerificationEmail(email, verificationLink);
                
                // 3. Return Error Status (403 Forbidden) so frontend knows to show specific message
                return res.status(403).json({ 
                    error: [{ message: "Your email is not verified. We have sent you a verification link. Please verify first." }], 
                    result: {} 
                });
            } catch (emailErr) {
                console.error("Verification Email send error:", emailErr);
                return res.status(500).json({ error: [{ message: "Failed to send verification email" }], result: {} });
            }
        }

        // ---------------------------------------------------------
        // Normal Flow: User IS verified, send Reset Password Link
        // ---------------------------------------------------------
        const token = Jwt.sign({ user_id, user_type }, process.env.EMAIL_RESET_KEY, { expiresIn: "30m" });
        const verificationLink = `${process.env.WEB_BASE_URL}login?exp=${token}&type=3`;

        try {
          await sendVerificationEmail(email, verificationLink);
          return res.status(200).json({ error: [], result: { message: "Reset password link sent to your email", status: 1 } });
        } catch (emailErr) {
          console.error("Email send error:", emailErr && emailErr.message ? emailErr.message : emailErr);
          return res.status(500).json({ error: [{ message: "Email sending failed" }], result: {} });
        }
      }
    });
  } catch (error) {
    console.error("Unhandled error:", error && error.message ? error.message : error);
    return res.status(500).json({ error: [{ message: "Unexpected server error" }], result: {} });
  }
};
/* ==========================================================================================
   sendEmailResetPasswords (kept but made safer)
   ========================================================================================== */
export const sendEmailResetPasswords = async (req, res) => {
  console.log("EMAIL USER ENV:", process.env.EMAIL_USER);

  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: [{ message: "Input data missing" }], result: {} });

    const query = "SELECT * FROM users WHERE email = ?";
    executeQuery({
      query,
      data: [email],
      callback: (err, userData) => {
        if (err) {
          console.error("SQL ERROR (RESET PASSWORD FLOW):", formatDbError(err));
          return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
        }

        if (!userData[0]) {
          return res.status(400).json({ error: [{ message: "this user not exists" }], result: {} });
        }

        const user_id = userData[0].id;
        const user_type = userData[0].user_type;

        const token = Jwt.sign({ user_id: user_id, user_type: user_type }, process.env.EMAIL_RESET_KEY, { expiresIn: "30m" });
        const verificationLink = `${process.env.WEB_BASE_URL}login?exp=${token}&type=3`;

        sendVerificationEmail(email, verificationLink)
          .then(() => {
            return res.status(200).json({ error: [], result: { message: "Verification email sent", status: 1 } });
          })
          .catch(emailErr => {
            console.error("Email send error:", emailErr && emailErr.message ? emailErr.message : emailErr);
            return res.status(500).json({ error: [{ message: "Email sending failed" }], result: {} });
          });
      }
    });
  } catch (error) {
    console.error("Unhandled exception (sendEmailResetPasswords):", error && error.message ? error.message : error);
    return res.status(500).json({ error: [{ message: "Email sending failed" }], result: {} });
  }
};

/* ==========================================================================================
   resetPassword
   ========================================================================================== */
export const resetPassword = async (req, res) => {
  try {
    const { password } = req.body;
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(400).json({ error: [{ message: "Token missing or invalid" }], result: {} });
    }
    const token = authHeader.split(" ")[1];
    const decoded = await verifyToken(token, process.env.EMAIL_RESET_KEY);
    console.log("Decoded JWT:", decoded);

    if (!decoded.user_id || !decoded.user_type || !password) {
      return res.status(400).json({ error: [{ message: "TYPE and ID and TOKEN are required" }], result: {} });
    }

    const query = "SELECT * FROM users WHERE id = ? AND user_type = ?";
    executeQuery({
      query,
      data: [decoded.user_id, decoded.user_type],
      callback: (err, userData) => {
        if (err) {
          console.error("SQL ERROR (RESET PASSWORD - SELECT):", formatDbError(err));
          return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
        }

        if (!userData[0]) {
          return res.status(400).json({ error: [{ message: "this user not exists" }], result: {} });
        }

        const queryUpdate = "UPDATE users SET password = ? WHERE id = ? AND user_type = ?";
        executeQuery({
          query: queryUpdate,
          data: [password, decoded.user_id, decoded.user_type],
          callback: (err, userData) => {
            if (err) {
              console.error("SQL ERROR (RESET PASSWORD - UPDATE):", formatDbError(err));
              return res.status(500).json({ error: [{ message: formatDbError(err) }], result: {} });
            }

            const result = { message: "Reset password successfully", status: 1 };
            return res.status(200).json({ error: [], result });
          }
        });
      }
    });
  } catch (error) {
    console.error("Reset password exception:", error && error.message ? error.message : error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
