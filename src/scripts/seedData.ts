import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { UPLOADS_DIR } from '../middleware/upload';
import { Note } from '../models/Note';
import { Review } from '../models/Review';
import { Transaction } from '../models/Transaction';
import { User, UserDesignation } from '../models/User';
import { recalculateNoteRating } from '../utils/noteHelpers';

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function createMinimalPdfBuffer(title: string, bodyLines: string[]): Buffer {
  const safeLines = [title, '', ...bodyLines].slice(0, 28);
  const textCommands = safeLines
    .map((line, index) => {
      const fontSize = index === 0 ? 16 : 11;
      const leading = index === 0 ? '0 0 Td' : '0 -18 Td';
      return `BT /F1 ${fontSize} Tf ${index === 0 ? '50 750 Td' : leading} (${escapePdfText(line)}) Tj ET`;
    })
    .join('\n');

  const streamContent = `${textCommands}\n`;
  const streamLength = Buffer.byteLength(streamContent, 'utf8');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${streamLength} >>\nstream\n${streamContent}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  const header = '%PDF-1.4\n';
  const chunks: string[] = [header];
  const offsets: number[] = [0];
  let currentOffset = Buffer.byteLength(header, 'utf8');

  for (const obj of objects) {
    offsets.push(currentOffset);
    chunks.push(obj);
    currentOffset += Buffer.byteLength(obj, 'utf8');
  }

  const xrefOffset = currentOffset;
  const xrefRows = ['0000000000 65535 f \n'];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefRows.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  const xref = `xref\n0 ${objects.length + 1}\n${xrefRows.join('')}`;
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(xref, trailer);
  return Buffer.from(chunks.join(''), 'utf8');
}

interface SeedUserSpec {
  name: string;
  email: string;
  designation: UserDesignation;
  college: string;
  department: string;
  course: string;
  year: string;
  bio: string;
}

const SEED_USERS: SeedUserSpec[] = [
  {
    name: 'Aarav Sharma',
    email: 'aarav@example.com',
    designation: 'student',
    college: 'National Institute of Technology',
    department: 'Computer Science',
    course: 'B.Tech CSE',
    year: '3rd Year',
    bio: 'CS undergrad sharing clean exam prep sheets, DSA patterns, and OS summaries.',
  },
  {
    name: 'Dr. Priya Nair',
    email: 'priya.nair@example.com',
    designation: 'teacher',
    college: 'National Institute of Technology',
    department: 'Computer Science',
    course: 'B.Tech CSE',
    year: 'Faculty',
    bio: 'Associate Professor teaching Algorithms, DBMS, and Distributed Systems.',
  },
  {
    name: 'Rohan Verma',
    email: 'rohan.verma@example.com',
    designation: 'student',
    college: 'Delhi Technological University',
    department: 'Electronics & Communication',
    course: 'B.Tech ECE',
    year: '2nd Year',
    bio: 'Signal processing enthusiast compiling solved numericals and circuit walkthroughs.',
  },
  {
    name: 'Prof. Meera Iyer',
    email: 'meera.iyer@example.com',
    designation: 'teacher',
    college: 'Indian Institute of Science',
    department: 'Mathematics',
    course: 'B.Sc Mathematics',
    year: 'Faculty',
    bio: 'Lecturer focused on Linear Algebra, Probability, and Real Analysis.',
  },
  {
    name: 'Ananya Patel',
    email: 'ananya.patel@example.com',
    designation: 'student',
    college: 'Vellore Institute of Technology',
    department: 'Mechanical Engineering',
    course: 'B.Tech Mechanical',
    year: '4th Year',
    bio: 'Final year mechanical student sharing thermodynamics formula handbooks.',
  },
  {
    name: 'Kabir Mehta',
    email: 'kabir.mehta@example.com',
    designation: 'student',
    college: 'Symbiosis Centre for Management',
    department: 'Management & Economics',
    course: 'BBA',
    year: '2nd Year',
    bio: 'Sharing concise microeconomics, accounting, and business statistics notes.',
  },
];

interface SeedNoteSpec {
  ownerIndex: number;
  title: string;
  description: string;
  subject: string;
  department: string;
  course: string;
  year: string;
  semester: string;
  ext: 'pdf' | 'txt';
  originalName: string;
  downloadCount: number;
  lines: string[];
}

const SEED_NOTES: SeedNoteSpec[] = [
  {
    ownerIndex: 0,
    title: 'Data Structures & Algorithms Quick Revision',
    description: 'Concise cheat sheet covering trees, graphs, dynamic programming, and complexity bounds.',
    subject: 'Data Structures & Algorithms',
    department: 'Computer Science',
    course: 'B.Tech CSE',
    year: '2nd Year',
    semester: 'Sem 3',
    ext: 'pdf',
    originalName: 'dsa-quick-revision.pdf',
    downloadCount: 84,
    lines: [
      'Subject: Data Structures & Algorithms (B.Tech CSE - Sem 3)',
      '1. Arrays & Hashing: O(1) average lookup with hash maps.',
      '2. Trees: BFS level-order uses Queue; DFS pre/in/post uses Stack.',
      '3. Graphs: Dijkstra for non-negative weights O((V + E) log V).',
      '4. Dynamic Programming: Define state, transition, and base cases.',
    ],
  },
  {
    ownerIndex: 1,
    title: 'Database Management Systems - Normalization & Indexing',
    description: 'Lecture slides converted to study notes on 1NF through BCNF, B+ Trees, and ACID transactions.',
    subject: 'Database Management Systems',
    department: 'Computer Science',
    course: 'B.Tech CSE',
    year: '3rd Year',
    semester: 'Sem 5',
    ext: 'pdf',
    originalName: 'dbms-normalization-indexing.pdf',
    downloadCount: 112,
    lines: [
      'Subject: Database Management Systems (Faculty Lecture Notes)',
      '1. Normalization: 1NF (atomic), 2NF (no partial dep), 3NF, BCNF.',
      '2. Indexing: B+ Trees keep all data pointers at leaf nodes for range scans.',
      '3. Concurrency: Strict 2PL guarantees conflict serializability.',
    ],
  },
  {
    ownerIndex: 0,
    title: 'Operating Systems - Deadlocks, Paging & Scheduling',
    description: 'Exam-focused summary of CPU scheduling algorithms, virtual memory paging, and Banker algorithm.',
    subject: 'Operating Systems',
    department: 'Computer Science',
    course: 'B.Tech CSE',
    year: '3rd Year',
    semester: 'Sem 5',
    ext: 'txt',
    originalName: 'os-scheduling-paging.txt',
    downloadCount: 65,
    lines: [
      'Operating Systems Study Summary',
      '- CPU Scheduling: FCFS, SJF (optimal avg wait), Round Robin (time quantum).',
      '- Deadlock Conditions: Mutual Exclusion, Hold & Wait, No Preemption, Circular Wait.',
      '- Virtual Memory: TLB hit reduces effective memory access time drastically.',
    ],
  },
  {
    ownerIndex: 1,
    title: 'Computer Networks - TCP/IP, Routing & Congestion Control',
    description: 'Detailed walkthrough of OSI layers, TCP 3-way handshake, AIMD, and Dijkstra link-state routing.',
    subject: 'Computer Networks',
    department: 'Computer Science',
    course: 'B.Tech CSE',
    year: '3rd Year',
    semester: 'Sem 6',
    ext: 'pdf',
    originalName: 'computer-networks-tcp-ip.pdf',
    downloadCount: 93,
    lines: [
      'Computer Networks - Transport & Network Layers',
      '1. TCP 3-Way Handshake: SYN -> SYN-ACK -> ACK.',
      '2. Congestion Control: Slow Start, AIMD, Fast Retransmit.',
      '3. Routing: Distance Vector (Bellman-Ford) vs Link State (OSPF).',
    ],
  },
  {
    ownerIndex: 2,
    title: 'Signals & Systems - Fourier and Laplace Transforms',
    description: 'Solved problems and property tables for Continuous-Time Fourier and Laplace transforms.',
    subject: 'Signals & Systems',
    department: 'Electronics & Communication',
    course: 'B.Tech ECE',
    year: '2nd Year',
    semester: 'Sem 4',
    ext: 'pdf',
    originalName: 'signals-fourier-laplace.pdf',
    downloadCount: 47,
    lines: [
      'Signals & Systems Transform Reference',
      '1. Linearity, Time-Shifting, Frequency-Shifting, Convolution Theorem.',
      '2. ROC of Laplace Transform determines causality and BIBO stability.',
      '3. Nyquist Sampling Theorem: fs >= 2 * fmax avoids aliasing.',
    ],
  },
  {
    ownerIndex: 2,
    title: 'Digital Logic Design - K-Maps & Sequential Circuits',
    description: 'Plain-text quick reference for Boolean simplification, flip-flops, and FSM state reduction.',
    subject: 'Digital Logic Design',
    department: 'Electronics & Communication',
    course: 'B.Tech ECE',
    year: '2nd Year',
    semester: 'Sem 3',
    ext: 'txt',
    originalName: 'digital-logic-kmaps.txt',
    downloadCount: 38,
    lines: [
      'Digital Logic Design Quick Notes',
      '- De Morgan Laws: (A+B)\' = A\'B\', (AB)\' = A\'+B\'.',
      '- Flip-Flops: SR, JK (toggles on 1,1), D (delay), T (toggle).',
      '- Moore FSM outputs depend only on state; Mealy depends on state + input.',
    ],
  },
  {
    ownerIndex: 3,
    title: 'Linear Algebra - Eigenvalues, SVD & Vector Spaces',
    description: 'Rigorous proofs and worked examples for rank-nullity, diagonalization, and SVD.',
    subject: 'Linear Algebra',
    department: 'Mathematics',
    course: 'B.Sc Mathematics',
    year: '1st Year',
    semester: 'Sem 2',
    ext: 'pdf',
    originalName: 'linear-algebra-eigenvalues-svd.pdf',
    downloadCount: 129,
    lines: [
      'Linear Algebra Lecture Notes',
      '1. Rank-Nullity Theorem: dim(Col A) + dim(Null A) = n.',
      '2. Spectral Theorem: Real symmetric matrices are orthogonally diagonalizable.',
      '3. SVD: A = U * Sigma * V^T works for any m x n matrix.',
    ],
  },
  {
    ownerIndex: 3,
    title: 'Probability & Statistics - Distributions & Hypothesis Testing',
    description: 'Formula sheet for Bayes theorem, Normal/Poisson distributions, p-values, and t-tests.',
    subject: 'Probability & Statistics',
    department: 'Mathematics',
    course: 'B.Sc Mathematics',
    year: '2nd Year',
    semester: 'Sem 3',
    ext: 'pdf',
    originalName: 'probability-statistics-sheet.pdf',
    downloadCount: 76,
    lines: [
      'Probability & Statistics Formula Sheet',
      '1. Bayes Theorem: P(A|B) = P(B|A)P(A) / P(B).',
      '2. Expected Value E[aX + b] = aE[X] + b; Var(aX + b) = a^2 Var(X).',
      '3. Central Limit Theorem: Sample mean approaches Normal as n grows.',
    ],
  },
  {
    ownerIndex: 4,
    title: 'Engineering Thermodynamics - Laws, Cycles & Entropy',
    description: 'Carnot, Otto, Diesel, and Rankine cycles with T-s and P-v diagram explanations.',
    subject: 'Thermodynamics',
    department: 'Mechanical Engineering',
    course: 'B.Tech Mechanical',
    year: '2nd Year',
    semester: 'Sem 4',
    ext: 'pdf',
    originalName: 'thermodynamics-cycles-entropy.pdf',
    downloadCount: 54,
    lines: [
      'Engineering Thermodynamics Handbook',
      '1. First Law: dQ = dU + dW for closed systems.',
      '2. Second Law: Carnot efficiency = 1 - T_cold / T_hot.',
      '3. Entropy principle: dS_universe >= 0 for any real process.',
    ],
  },
  {
    ownerIndex: 4,
    title: 'Fluid Mechanics - Bernoulli Equation & Boundary Layers',
    description: 'Key dimensionless numbers (Reynolds, Froude, Mach) and pipe flow head-loss notes.',
    subject: 'Fluid Mechanics',
    department: 'Mechanical Engineering',
    course: 'B.Tech Mechanical',
    year: '3rd Year',
    semester: 'Sem 5',
    ext: 'txt',
    originalName: 'fluid-mechanics-bernoulli.txt',
    downloadCount: 41,
    lines: [
      'Fluid Mechanics Summary Notes',
      '- Continuity Equation: A1 * V1 = A2 * V2 (incompressible steady flow).',
      '- Bernoulli: P/(rho*g) + V^2/(2g) + z = constant along streamline.',
      '- Reynolds Number Re = rho * V * D / mu (Laminar < 2000 in pipes).',
    ],
  },
  {
    ownerIndex: 5,
    title: 'Principles of Microeconomics - Elasticity & Market Structures',
    description: 'Clear comparison of perfect competition, monopoly, oligopoly, and consumer surplus.',
    subject: 'Microeconomics',
    department: 'Management & Economics',
    course: 'BBA',
    year: '1st Year',
    semester: 'Sem 2',
    ext: 'pdf',
    originalName: 'microeconomics-market-structures.pdf',
    downloadCount: 59,
    lines: [
      'Microeconomics Core Concepts',
      '1. Price Elasticity of Demand = % change in Qd / % change in P.',
      '2. Profit Maximization occurs where Marginal Revenue = Marginal Cost.',
      '3. Nash Equilibrium: No player gains by unilaterally changing strategy.',
    ],
  },
  {
    ownerIndex: 5,
    title: 'Financial Accounting - Balance Sheet & Cash Flow Ratios',
    description: 'Quick reference for liquidity, solvency, profitability ratios, and working capital.',
    subject: 'Financial Accounting',
    department: 'Management & Economics',
    course: 'BBA',
    year: '2nd Year',
    semester: 'Sem 3',
    ext: 'txt',
    originalName: 'financial-accounting-ratios.txt',
    downloadCount: 33,
    lines: [
      'Financial Accounting Cheat Sheet',
      '- Accounting Equation: Assets = Liabilities + Shareholders Equity.',
      '- Current Ratio = Current Assets / Current Liabilities.',
      '- Operating Cash Flow = Net Income + Non-Cash Expenses - Working Capital Delta.',
    ],
  },
];

export async function seedDatabase(options: { reset?: boolean } = {}): Promise<{
  usersCreated: number;
  notesCreated: number;
  reviewsCreated: number;
  transactionsCreated: number;
}> {
  const { reset = false } = options;

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

  if (reset) {
    const existingNotes = await Note.find().select('file.filePath').lean();
    for (const n of existingNotes) {
      if (n.file?.filePath) {
        const fullPath = path.resolve(process.cwd(), n.file.filePath);
        if (fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
        }
      }
    }

    await Promise.all([
      Transaction.deleteMany({}),
      Review.deleteMany({}),
      Note.deleteMany({}),
      User.deleteMany({}),
    ]);
  }

  const users = [];
  for (const spec of SEED_USERS) {
    const user = await User.create({
      ...spec,
      password: 'Password@123',
      chocolateBalance: 0,
      totalEarnings: 0,
    });
    users.push(user);
  }

  const notes = [];
  for (let i = 0; i < SEED_NOTES.length; i += 1) {
    const spec = SEED_NOTES[i];
    const owner = users[spec.ownerIndex];
    const fileName = `seed-${i + 1}-${crypto.randomBytes(4).toString('hex')}.${spec.ext}`;
    const relativePath = path.join('uploads', fileName).replace(/\\/g, '/');
    const absolutePath = path.join(UPLOADS_DIR, fileName);

    const fileBuffer =
      spec.ext === 'pdf'
        ? createMinimalPdfBuffer(spec.title, spec.lines)
        : Buffer.from(`${spec.title}\n${'='.repeat(spec.title.length)}\n\n${spec.lines.join('\n')}\n`, 'utf8');

    fs.writeFileSync(absolutePath, fileBuffer);

    const note = await Note.create({
      title: spec.title,
      description: spec.description,
      subject: spec.subject,
      department: spec.department,
      course: spec.course,
      year: spec.year,
      semester: spec.semester,
      file: {
        originalName: spec.originalName,
        fileName,
        filePath: relativePath,
        mimeType: spec.ext === 'pdf' ? 'application/pdf' : 'text/plain',
        size: fileBuffer.length,
      },
      uploadedBy: owner._id,
      downloadCount: spec.downloadCount,
      chocolateCount: 0,
      ratingAverage: 0,
      ratingCount: 0,
      status: 'published',
    });

    notes.push(note);
  }

  const reviewSpecs: Array<{ noteIndex: number; userIndex: number; rating: number; comment: string }> = [
    { noteIndex: 0, userIndex: 1, rating: 5, comment: 'Very well-structured revision sheet for midterm prep.' },
    { noteIndex: 0, userIndex: 2, rating: 4, comment: 'Graph algorithms section saved me hours!' },
    { noteIndex: 1, userIndex: 0, rating: 5, comment: 'Best explanation of BCNF and B+ tree splits.' },
    { noteIndex: 1, userIndex: 3, rating: 5, comment: 'Crystal clear examples and clean formatting.' },
    { noteIndex: 2, userIndex: 4, rating: 4, comment: 'Super concise Banker algorithm notes.' },
    { noteIndex: 3, userIndex: 0, rating: 5, comment: 'TCP congestion control diagram notes are awesome.' },
    { noteIndex: 4, userIndex: 0, rating: 4, comment: 'Helpful Laplace ROC table.' },
    { noteIndex: 6, userIndex: 0, rating: 5, comment: 'SVD proof finally clicked after reading this!' },
    { noteIndex: 6, userIndex: 2, rating: 5, comment: 'Essential reference for Linear Algebra finals.' },
    { noteIndex: 7, userIndex: 5, rating: 4, comment: 'Great stats formula sheet for quick lookup.' },
    { noteIndex: 8, userIndex: 2, rating: 5, comment: 'Carnot and Rankine cycle summaries are spot on.' },
    { noteIndex: 10, userIndex: 0, rating: 4, comment: 'Clear breakdown of Nash equilibrium.' },
  ];

  const touchedNoteIds = new Set<string>();
  for (const r of reviewSpecs) {
    const note = notes[r.noteIndex];
    const reviewer = users[r.userIndex];
    if (note.uploadedBy.toString() === reviewer._id.toString()) continue;

    await Review.create({
      note: note._id,
      user: reviewer._id,
      rating: r.rating,
      comment: r.comment,
    });
    touchedNoteIds.add(note._id.toString());
  }

  for (const noteId of touchedNoteIds) {
    await recalculateNoteRating(noteId);
  }

  const now = new Date();
  const monthsAgo = (n: number): Date =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 15, 10, 0, 0));

  const txSpecs: Array<{
    supporterIndex: number;
    noteIndex: number;
    quantity: number;
    message: string;
    monthsBack: number;
  }> = [
    { supporterIndex: 2, noteIndex: 0, quantity: 3, message: 'Thanks for the DSA revision sheet!', monthsBack: 5 },
    { supporterIndex: 4, noteIndex: 0, quantity: 2, message: 'Helped me ace my coding interview.', monthsBack: 2 },
    { supporterIndex: 0, noteIndex: 1, quantity: 5, message: 'Thank you maam for these DBMS notes!', monthsBack: 4 },
    { supporterIndex: 2, noteIndex: 1, quantity: 2, message: 'Great B+ tree explanation.', monthsBack: 1 },
    { supporterIndex: 5, noteIndex: 3, quantity: 3, message: 'Networking notes were super clear.', monthsBack: 0 },
    { supporterIndex: 0, noteIndex: 6, quantity: 4, message: 'SVD and eigenvalues made easy!', monthsBack: 3 },
    { supporterIndex: 1, noteIndex: 4, quantity: 2, message: 'Nice Laplace transform summary.', monthsBack: 2 },
    { supporterIndex: 3, noteIndex: 8, quantity: 3, message: 'Clean thermodynamics diagrams.', monthsBack: 1 },
    { supporterIndex: 0, noteIndex: 10, quantity: 2, message: 'Helpful microeconomics review!', monthsBack: 0 },
    { supporterIndex: 1, noteIndex: 2, quantity: 2, message: 'Solid OS exam prep notes.', monthsBack: 0 },
  ];

  for (let i = 0; i < txSpecs.length; i += 1) {
    const spec = txSpecs[i];
    const supporter = users[spec.supporterIndex];
    const note = notes[spec.noteIndex];
    if (note.uploadedBy.toString() === supporter._id.toString()) continue;

    const amount = spec.quantity * 10;
    const createdAt = monthsAgo(spec.monthsBack);
    const reference = `CHOC-SEED-${String(i + 1).padStart(3, '0')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    await Transaction.create({
      supporter: supporter._id,
      creator: note.uploadedBy,
      note: note._id,
      quantity: spec.quantity,
      amount,
      message: spec.message,
      status: 'SUCCESS',
      reference,
      createdAt,
      updatedAt: createdAt,
    });

    await Promise.all([
      User.findByIdAndUpdate(note.uploadedBy, {
        $inc: { chocolateBalance: spec.quantity, totalEarnings: amount },
      }),
      Note.findByIdAndUpdate(note._id, {
        $inc: { chocolateCount: spec.quantity },
      }),
    ]);
  }

  return {
    usersCreated: users.length,
    notesCreated: notes.length,
    reviewsCreated: reviewSpecs.length,
    transactionsCreated: txSpecs.length,
  };
}

export async function seedIfEmpty(): Promise<boolean> {
  const existingUsers = await User.countDocuments();
  if (existingUsers > 0) {
    return false;
  }

  const summary = await seedDatabase({ reset: false });
  console.log(
    `Auto-seeded empty database: ${summary.usersCreated} users, ${summary.notesCreated} notes, ${summary.reviewsCreated} reviews, ${summary.transactionsCreated} transactions`
  );
  return true;
}
