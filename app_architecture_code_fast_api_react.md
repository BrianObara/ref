# FastAPI + React — Starter Project (Referral system + tasks)

This document contains a full starter scaffold for the architecture you sketched: **React frontend** + **FastAPI backend** + **PostgreSQL** + **Referral multi-level logic** + **Celery (Redis)** for background jobs + **Docker Compose**.

---

## Project layout

```
project/
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── models.py
│   │   ├── schemas.py
│   │   ├── db.py
│   │   ├── auth.py
│   │   ├── crud.py
│   │   ├── referrals.py
│   │   ├── tasks.py
│   │   └── celery_worker.py
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── package.json
│   ├── public/
│   └── src/
│       ├── index.jsx
│   │   ├── App.jsx
│   │   ├── api.js
│   │   └── pages/
│   │       ├── Home.jsx
│   │       ├── Tasks.jsx
│   │       └── Profile.jsx
├── docker-compose.yml
└── README.md
```

---

> **Notes**: This starter focuses on correctness and minimal viable referral logic. It intentionally keeps UI simple so you can plug it into your React design.

---

## Important environment variables

```
POSTGRES_USER=postgres
POSTGRES_PASSWORD=postgres
POSTGRES_DB=appdb
DATABASE_URL=postgresql+psycopg2://postgres:postgres@db:5432/appdb
SECRET_KEY=your-secret-key
ACCESS_TOKEN_EXPIRE_MINUTES=60
REDIS_URL=redis://redis:6379/0
```

---

## Backend — `backend/app/config.py`

```python
# config.py
import os
from pydantic import BaseSettings

class Settings(BaseSettings):
    DATABASE_URL: str = os.getenv("DATABASE_URL")
    SECRET_KEY: str = os.getenv("SECRET_KEY", "dev-secret")
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "60"))
    REDIS_URL: str = os.getenv("REDIS_URL", "redis://localhost:6379/0")

settings = Settings()
```

## Backend — `backend/app/db.py`

```python
# db.py
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base
from .config import settings

engine = create_engine(settings.DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

# dependency
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
```

## Backend — `backend/app/models.py`

```python
# models.py
from sqlalchemy import Column, Integer, String, ForeignKey, Float, Boolean, DateTime, func
from sqlalchemy.orm import relationship
from .db import Base

class User(Base):
    __tablename__ = 'users'
    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True, nullable=False)
    email = Column(String, unique=True, index=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    referral_code = Column(String, unique=True, index=True)
    referred_by_id = Column(Integer, ForeignKey('users.id'), nullable=True)
    balance = Column(Float, default=0.0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    referred_by = relationship('User', remote_side=[id], backref='referrals')

class Transaction(Base):
    __tablename__ = 'transactions'
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey('users.id'))
    amount = Column(Float)
    type = Column(String)  # e.g. 'credit', 'debit', 'commission'
    metadata = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    user = relationship('User')

class Task(Base):
    __tablename__ = 'tasks'
    id = Column(Integer, primary_key=True, index=True)
    title = Column(String)
    reward = Column(Float, default=0.0)
    completed = Column(Boolean, default=False)
    assigned_to = Column(Integer, ForeignKey('users.id'), nullable=True)

    user = relationship('User')
```

## Backend — `backend/app/schemas.py`

```python
# schemas.py
from pydantic import BaseModel
from typing import Optional

class UserCreate(BaseModel):
    username: str
    email: str
    password: str
    referral_code: Optional[str] = None

class UserOut(BaseModel):
    id: int
    username: str
    email: str
    balance: float
    referral_code: Optional[str]

    class Config:
        orm_mode = True

class Token(BaseModel):
    access_token: str
    token_type: str
```

## Backend — `backend/app/auth.py` (JWT quick helper)

```python
# auth.py
from datetime import datetime, timedelta
from jose import jwt, JWTError
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session
from .config import settings
from . import crud, models, db

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/token")

ALGORITHM = "HS256"

def verify_password(plain, hashed):
    return pwd_context.verify(plain, hashed)

def get_password_hash(password):
    return pwd_context.hash(password)

def create_access_token(data: dict, expires_delta: timedelta | None = None):
    to_encode = data.copy()
    expire = datetime.utcnow() + (expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt

def get_current_user(token: str = Depends(oauth2_scheme), db: Session = Depends(db.get_db)):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
        user_id: int = int(payload.get("sub"))
        if user_id is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
    user = crud.get_user(db, user_id=user_id)
    if not user:
        raise credentials_exception
    return user
```

## Backend — `backend/app/crud.py`

```python
# crud.py
from sqlalchemy.orm import Session
from . import models
from .auth import get_password_hash
import secrets


def create_user(db: Session, username: str, email: str, password: str, referral_code: str | None = None):
    hashed = get_password_hash(password)
    code = secrets.token_hex(4)
    user = models.User(username=username, email=email, hashed_password=hashed, referral_code=code)
    if referral_code:
        referrer = db.query(models.User).filter(models.User.referral_code == referral_code).first()
        if referrer:
            user.referred_by = referrer
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def get_user_by_username(db: Session, username: str):
    return db.query(models.User).filter(models.User.username == username).first()


def get_user(db: Session, user_id: int):
    return db.query(models.User).filter(models.User.id == user_id).first()


def create_task(db: Session, title: str, reward: float, assigned_to: int | None = None):
    t = models.Task(title=title, reward=reward, assigned_to=assigned_to)
    db.add(t)
    db.commit()
    db.refresh(t)
    return t


def complete_task(db: Session, task_id: int, user_id: int):
    task = db.query(models.Task).filter(models.Task.id == task_id, models.Task.assigned_to == user_id).first()
    if not task:
        return None
    task.completed = True
    # credit user
    user = db.query(models.User).get(user_id)
    user.balance += task.reward
    txn = models.Transaction(user_id=user.id, amount=task.reward, type='credit', metadata=f'Task {task.id}')
    db.add(txn)
    db.commit()
    db.refresh(task)
    return task
```

## Backend — `backend/app/referrals.py` (multi-level commission logic)

```python
# referrals.py
from sqlalchemy.orm import Session
from . import models

# config for levels
COMMISSION_LEVELS = [0.10, 0.03, 0.01]   # Level A:10%, B:3%, C:1%
REBATE_LEVELS = [0.02, 0.01]             # Rebates example


def distribute_commission_on_reward(db: Session, user: models.User, reward_amount: float):
    """
    When `user` earns reward_amount, distribute commissions to ancestors.
    Walk up to 3 levels.
    """
    ancestor = user.referred_by
    level = 0
    while ancestor and level < len(COMMISSION_LEVELS):
        pct = COMMISSION_LEVELS[level]
        commission = reward_amount * pct
        ancestor.balance += commission
        txn = models.Transaction(user_id=ancestor.id, amount=commission, type='commission', metadata=f'Level{level+1} commission from user {user.id}')
        db.add(txn)
        db.commit()
        level += 1
        ancestor = ancestor.referred_by
```

## Backend — `backend/app/tasks.py` (tie referral distribution)

```python
# tasks.py
from sqlalchemy.orm import Session
from . import crud, referrals


def complete_task_and_distribute(db: Session, task_id: int, user_id: int):
    task = crud.complete_task(db, task_id, user_id)
    if not task:
        return None
    user = crud.get_user(db, user_id)
    # distribute multi-level commissions
    referrals.distribute_commission_on_reward(db, user, task.reward)
    return task
```

## Backend — `backend/app/celery_worker.py`

```python
# celery_worker.py
from celery import Celery
from .config import settings

celery = Celery(__name__, broker=settings.REDIS_URL, backend=settings.REDIS_URL)

@celery.task
def process_payout(user_id: int, amount: float):
    # example: send to payment gateway or mark as processed
    print(f"Processing payout {amount} for user {user_id}")
    return True
```

## Backend — `backend/app/main.py`

```python
# main.py
from fastapi import FastAPI, Depends, HTTPException
from sqlalchemy.orm import Session
from . import db, crud, schemas, auth, tasks as task_logic
from .db import Base, engine

Base.metadata.create_all(bind=engine)

app = FastAPI(title='Referral Tasks API')

@app.post('/register', response_model=schemas.UserOut)
def register(u: schemas.UserCreate, db: Session = Depends(db.get_db)):
    existing = crud.get_user_by_username(db, u.username)
    if existing:
        raise HTTPException(400, 'username taken')
    user = crud.create_user(db, u.username, u.email, u.password, referral_code=u.referral_code)
    return user

@app.post('/token')
def login_for_token(form_data: dict = Depends()):
    # Simplified — replace with OAuth2PasswordRequestForm
    raise HTTPException(501, 'Token endpoint not implemented in stub')

@app.post('/tasks', response_model=dict)
def create_task(payload: dict, db: Session = Depends(db.get_db)):
    t = crud.create_task(db, title=payload.get('title'), reward=float(payload.get('reward', 0)), assigned_to=payload.get('assigned_to'))
    return {'id': t.id, 'title': t.title}

@app.post('/tasks/{task_id}/complete')
def complete(task_id: int, user_id: int, db: Session = Depends(db.get_db)):
    task = task_logic.complete_task_and_distribute(db, task_id, user_id)
    if not task:
        raise HTTPException(404, 'task not found or not assigned')
    return {'ok': True}
```

> _This `main.py` is intentionally compact. In production split routers and use proper OAuth2 form handling._

---

## Backend — `backend/requirements.txt`

```
fastapi
uvicorn
sqlalchemy
psycopg2-binary
python-jose[cryptography]
passlib[bcrypt]
celery
redis
pydantic
```

---

## Docker Compose (dev) — `docker-compose.yml`

```yaml
version: '3.8'
services:
  db:
    image: postgres:15
    restart: always
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: appdb
    volumes:
      - db-data:/var/lib/postgresql/data
    ports:
      - '5432:5432'

  redis:
    image: redis:7
    ports:
      - '6379:6379'

  backend:
    build: ./backend
    depends_on:
      - db
      - redis
    environment:
      DATABASE_URL: postgresql+psycopg2://postgres:postgres@db:5432/appdb
      SECRET_KEY: dev-secret
      REDIS_URL: redis://redis:6379/0
    ports:
      - '8000:8000'
    command: uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload

  frontend:
    build: ./frontend
    ports:
      - '3000:3000'

volumes:
  db-data:
```

---

## Frontend — `frontend/src/api.js` (simple fetch wrappers)

```javascript
// api.js
const API_BASE = process.env.REACT_APP_API_BASE || 'http://localhost:8000';

export async function register(payload){
  const res = await fetch(`${API_BASE}/register`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload)
  });
  return res.json();
}

export async function createTask(payload){
  const res = await fetch(`${API_BASE}/tasks`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload)
  });
  return res.json();
}

export async function completeTask(taskId, userId){
  const res = await fetch(`${API_BASE}/tasks/${taskId}/complete?user_id=${userId}`, {
    method: 'POST'
  });
  return res.json();
}
```

## Frontend — `frontend/src/App.jsx`

```jsx
import React from 'react';
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
import Home from './pages/Home';
import Tasks from './pages/Tasks';
import Profile from './pages/Profile';

export default function App(){
  return (
    <BrowserRouter>
      <nav style={{padding:20}}>
        <Link to='/'>Home</Link> | <Link to='/tasks'>Tasks</Link> | <Link to='/profile'>Profile</Link>
      </nav>
      <Routes>
        <Route path='/' element={<Home/>} />
        <Route path='/tasks' element={<Tasks/>} />
        <Route path='/profile' element={<Profile/>} />
      </Routes>
    </BrowserRouter>
  );
}
```

## Frontend — `frontend/src/pages/Tasks.jsx`

```jsx
import React, {useState} from 'react';
import { createTask, completeTask } from '../api';

export default function Tasks(){
  const [title, setTitle] = useState('');
  const [reward, setReward] = useState(1);

  async function handleCreate(){
    const res = await createTask({title, reward});
    alert('Created: ' + JSON.stringify(res));
  }

  return (
    <div style={{padding:20}}>
      <h2>Tasks</h2>
      <input value={title} onChange={e=>setTitle(e.target.value)} placeholder='title' />
      <input type='number' value={reward} onChange={e=>setReward(Number(e.target.value))} />
      <button onClick={handleCreate}>Create Task</button>
    </div>
  );
}
```

---

## README — How referral flow works (summary)

1. When a user registers with `referral_code=X`, we set `referred_by` to the user owning that code.
2. When the referred user completes a task and earns reward `R`, the system:
   - credits the user's balance by `R` (task reward)
   - walks the `referred_by` chain up to 3 levels and gives commissions according to `COMMISSION_LEVELS` (10%, 3%, 1%) and records transactions
3. Admin approves withdrawals (you can implement an admin endpoint to list pending withdrawals — not included here for brevity)

---

## Next steps / recommended improvements

- Implement proper OAuth2PasswordRequestForm token endpoint and refresh tokens.
- Add pagination and filtering for tasks and user lists.
- Add tests (pytest) for the referral distribution logic.
- Harden with input validation, rate limits, and logging.
- Add UI for referrals — display referral link and referred users tree.

---

If you want, I can:
- Convert backend to Django (DRF) with similar referral logic.
- Add detailed unit tests for `referrals.distribute_commission_on_reward`.
- Generate a polished React UI with Tailwind components.

Tell me which of those you'd like next.

