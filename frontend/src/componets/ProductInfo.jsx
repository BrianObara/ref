import React from 'react'

const product = {
  name: "Wireless Headphones",
  price: 99.99,
  description: "High-quality wireless headphones with noise cancellation.",
  inStock: true
}

const ProductInfo = () => {
  return (
    <div>
      <h1>{product.name}</h1>
      <p>Price: ${product.price}</p>
      <p>{product.description}</p>
      <p>{product.inStock ? "In Stock" : "Out of Stock"}</p>
    </div>
  )
}

export default ProductInfo

